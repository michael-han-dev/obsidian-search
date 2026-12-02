import assert from "node:assert/strict";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Page } from "playwright-core";
import type { SearchOutcome } from "../../src/core/types.ts";
import { ENCODER, embeddingFingerprint } from "../../src/core/encoder-spec.ts";
import { QUERIES } from "../../test/fixtures/vault.ts";
import { closeModal, engineStatus, importInSetup, launch, liveRoot, OFFLINE_ARGS, openAndWait, openSetup, prepare, type Session, userGuard, waitForLabel, waitForSetup, writeFixture } from "./harness.ts";
import { walk } from "./report.ts";

const previousDist = process.argv[2];
const previousModel = resolve(process.argv[3] ?? "dev-assets/model");
if (!previousDist) throw new Error("Usage: node scripts/live/check-native-upgrade.ts <previous BGE dist directory> [previous BGE model folder]");
const live = liveRoot(resolve("dev-assets/native-upgrade"));
const guardBefore = await userGuard(live);
const port = 9369;
const env = { PATH: "/usr/bin:/bin" };
const probe = (page: Page) => page.evaluate(async (queries) => {
	const plugin = (window as any).app.plugins.plugins.dowse;
	const result = [];
	for (const text of queries) {
		const reply: SearchOutcome | null = await plugin.search(text, 10);
		if (reply?.kind !== "results") throw new Error(`${text} returned ${reply?.kind}`);
		result.push({ paths: reply.files.map((file) => file.path), backend: reply.queryBackend });
	}
	return result;
}, QUERIES.map(({ text }) => text));

async function importModel(page: Page, folder: string): Promise<void> {
	await openSetup(page);
	await importInSetup(page, folder);
	const state = await waitForSetup(page, ({ label }) => ["failed", "ready", "indexing"].includes(label));
	assert.notEqual(state.label, "failed", state.text);
	await closeModal(page);
	await waitForLabel(page, ["ready"]);
}

async function savedIndex(page: Page, expectedFingerprint?: string) {
	const end = Date.now() + 15000;
	while (Date.now() < end) {
		const pointer = (await walk(join(live.dataDir, "vaults"))).find((path) => path.endsWith("/index.json"));
		if (pointer) {
			const bytes = await readFile(pointer);
			const meta = JSON.parse(JSON.parse(bytes.toString()).meta);
			const fingerprint: unknown = meta.fingerprint;
			assert.ok(typeof fingerprint === "string");
			if (!expectedFingerprint || fingerprint === expectedFingerprint) {
				return { bytes, pointer, fingerprint };
			}
		}
		await page.waitForTimeout(100);
	}
	throw new Error("Timed out waiting for the vault to save its completed index");
}

let session: Session | null = null;
try {
	await prepare(live, { fresh: true, pluginDist: resolve(previousDist) });
	await writeFixture(live);
	session = await launch(live, port, OFFLINE_ARGS, { env });
	await openAndWait(session, { trust: true, label: "model-needed" });
	await importModel(session.page, previousModel);
	const previous = await probe(session.page);
	assert.ok(previous.some(({ paths }) => paths.length > 0), "Expected searchable notes in the BGE build");
	assert.ok((await engineStatus(session.page)).passageInferences > 0, "The older build did not create the index");
	const bge = await savedIndex(session.page);
	const oldNativeFiles = new Set(await walk(join(live.dataDir, "native")));
	const gteFingerprint = await embeddingFingerprint(ENCODER);
	assert.notEqual(bge.fingerprint, gteFingerprint, "Expected a previous BGE index");
	await session.close();

	await prepare(live, { fresh: false });
	session = await launch(live, port, OFFLINE_ARGS, { env });
	await openAndWait(session, { label: "model-needed" });
	const beforeSetup = await session.page.evaluate(async (text) => {
		const result: SearchOutcome | null = await (window as any).app.plugins.plugins.dowse.search(text, 10);
		return result?.kind;
	}, QUERIES[0]!.text);
	assert.equal(beforeSetup, "not-ready", "Old embeddings must never serve GTE queries");
	assert.equal((await engineStatus(session.page)).coverage.embeddedSources, 0);
	await importModel(session.page, live.modelSource);
	const upgraded = await probe(session.page);
	assert.ok(upgraded.every(({ backend }) => backend === "native-cpu"));
	assert.equal(upgraded[0]?.paths[0], QUERIES[0]!.expectedSource);
	assert.ok((await engineStatus(session.page)).passageInferences > 0, "The GTE build must re-embed the BGE vault");
	const gte = await savedIndex(session.page, gteFingerprint);
	assert.equal(gte.pointer, bge.pointer, "The rebuilt index must belong to the same vault");
	await session.close();

	session = await launch(live, port, OFFLINE_ARGS, { env });
	await openAndWait(session);
	assert.deepEqual(await probe(session.page), upgraded);
	assert.equal((await engineStatus(session.page)).passageInferences, 0, "Restart should restore the GTE index");
	assert.deepEqual(await readFile(gte.pointer), gte.bytes);
	console.log("PASS offline BGE upgrade required GTE setup, rebuilt the index and restored native rankings on restart");
	await session.close();

	const helper = (await walk(join(live.dataDir, "native"))).find((path) => path.endsWith("/dowse-query-ort") && !oldNativeFiles.has(path));
	assert.ok(helper);
	const binary = await readFile(helper);
	try {
		await writeFile(helper, Buffer.concat([binary, Buffer.of(0)]));
		session = await launch(live, port, OFFLINE_ARGS, { env });
		await openAndWait(session);
		assert.ok((await probe(session.page)).every(({ backend }) => backend === "web"));
		const status = await engineStatus(session.page);
		assert.ok(status.nativeQuery.kind === "unavailable" && status.nativeQuery.reason.includes("failed verification"));
		console.log("PASS tampered native helper was rejected and search fell back to web");
		await session.close();
	} finally {
		await writeFile(helper, binary);
	}

	session = await launch(live, port, OFFLINE_ARGS, { env });
	await openAndWait(session);
	const model = join(live.dataDir, "models", ENCODER.folderName, ENCODER.model.name);
	await rename(model, model + ".original");
	try {
		await writeFile(model, "This file does not match the verified model.");
		assert.ok((await probe(session.page)).every(({ backend }) => backend === "web"));
		const status = await engineStatus(session.page);
		assert.ok(status.nativeQuery.kind === "unavailable" && status.nativeQuery.reason.includes("failed SHA-256 verification"));
		console.log("PASS native rejected a model replaced after startup and used the web session");
	} finally {
		await rename(model + ".original", model);
	}
} finally {
	await session?.close();
	assert.deepEqual(await userGuard(live), guardBefore);
}
