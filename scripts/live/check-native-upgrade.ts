import assert from "node:assert/strict";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Page } from "playwright-core";
import type { SearchOutcome } from "../../src/core/types.ts";
import { ENCODER } from "../../src/core/encoder-spec.ts";
import { QUERIES } from "../../test/fixtures/vault.ts";
import { engineStatus, installModel, launch, liveRoot, OFFLINE_ARGS, openAndWait, prepare, type Session, userGuard, writeFixture } from "./harness.ts";
import { walk } from "./report.ts";

const previousDist = process.argv[2];
if (!previousDist) throw new Error("Usage: node scripts/live/check-native-upgrade.ts <pre-native dist directory>");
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

let session: Session | null = null;
try {
	await prepare(live, { fresh: true, pluginDist: resolve(previousDist) });
	await writeFixture(live);
	await installModel(live);
	session = await launch(live, port, OFFLINE_ARGS, { env });
	await openAndWait(session, { trust: true });
	const previous = await probe(session.page);
	assert.ok(previous.every(({ backend }) => !backend), "Expected a build from before native query embedding");
	assert.ok((await engineStatus(session.page)).passageInferences > 0, "The older build did not create the index");
	await session.page.waitForTimeout(3000);
	const pointer = (await walk(join(live.dataDir, "vaults"))).find((path) => path.endsWith("/index.json"));
	assert.ok(pointer, "The older build did not save an index");
	const snapshot = await readFile(pointer);
	await session.close();

	await prepare(live, { fresh: false });
	session = await launch(live, port, OFFLINE_ARGS, { env });
	await openAndWait(session);
	const upgraded = await probe(session.page);
	assert.ok(upgraded.every(({ backend }) => backend === "native-cpu"));
	assert.deepEqual(upgraded.map(({ paths }) => paths), previous.map(({ paths }) => paths));
	assert.equal((await engineStatus(session.page)).passageInferences, 0);
	assert.deepEqual(await readFile(pointer), snapshot);
	console.log("PASS offline upgrade restored the pre-native snapshot unchanged, with zero passage inferences and identical file rankings");
	await session.close();

	const helper = (await walk(join(live.dataDir, "native"))).find((path) => path.endsWith("/dowse-query-ort"));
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
