// Run after npm run build, with qmd 2.9.0 and its model cache in dev-assets/qmd-comparison.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { cpus, loadavg } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { detailCases } from "../../test/fixtures/model-chunk-detail.ts";
import { QUERIES } from "../../test/fixtures/vault.ts";
import { loadNotes } from "../load/notes.ts";
import { installModel, launch, liveRoot, OFFLINE_ARGS, openAndWait, prepare, userGuard, writeNotes } from "./harness.ts";

const qmdDir = resolve("dev-assets/qmd-comparison");
process.env.XDG_CACHE_HOME = join(qmdDir, "cache");
const qmd = join(qmdDir, "node_modules/@tobilu/qmd");
const { createStore } = await import(pathToFileURL(join(qmd, "dist/index.js")));
const version = JSON.parse(await readFile(join(qmd, "package.json"), "utf8")).version;
assert.equal(version, "2.9.0");
const notes = loadNotes(1000);
const bank = await readFile("test/fixtures/search-100.tsv", "utf8");
const cases = bank.trimEnd().split("\n").slice(1).map(line => {
	const [group, query, evidence] = line.split("\t");
	const clauses = evidence.toLowerCase().split(" && ").map(clue => clue.split(" || "));
	const relevant = notes.filter(note => clauses.every(options => options.some(part => note.text.toLowerCase().includes(part)))).map(n => n.path);
	assert.ok(relevant.length, query);
	return { group, query, relevant };
});
assert.equal(cases.length, 100);
assert.equal(new Set(cases.map(c => c.query)).size, 100);
assert.ok(cases.every(c => !QUERIES.some(old => old.text === c.query)));
const root = resolve("dev-assets/search-100");
await mkdir(root, { recursive: true });
const out = await mkdtemp(join(root, "run-"));
const live = liveRoot(join(out, "live"));
const guard = await userGuard(live);
const meta = { fixtureSha256: createHash("sha256").update(bank).digest("hex"), version, cpu: cpus()[0].model, cores: cpus().length, load: loadavg() };
const save = (name, value) => writeFile(join(out, name + ".json"), JSON.stringify(value, null, 1));
await save("judgments", cases);
console.log(out, meta);
let session, store;
try {
	await prepare(live, { fresh: true });
	await writeNotes(live.vault, Object.fromEntries(notes.map(n => [n.path, n.text])));
	await installModel(live);
	store = await createStore({ dbPath: join(out, "qmd.sqlite"), config: { collections: { vault: { path: live.vault, pattern: "**/*.md" } } } });
	const llm = store.internal.llm;
	assert.equal((await llm.getDeviceInfo({ allowBuild: false })).gpu, "metal");
	async function index(expected, chunks) {
		await store.update();
		const encoded = await store.embed();
		assert.equal(encoded.errors, 0);
		assert.equal(encoded.chunksEmbedded, chunks);
		const status = await store.getStatus();
		assert.equal(status.totalDocuments, expected);
		assert.equal(status.needsEmbedding, 0);
	}
	await index(1000, 1001);
	session = await launch(live, 9382, OFFLINE_ARGS, { env: { DOWSE_IDLE_MS: "900000" } });
	await openAndWait(session, { trust: true, timeout: 600000 });
	const page = session.page;
	const counters = () => page.evaluate(() => window.app.plugins.plugins.dowse.status.counters.queryInferences);
	const before = await counters();
	let qmdCalls = 0;
	const embed = llm.embed.bind(llm);
	llm.embed = async (...args) => { qmdCalls++; return embed(...args); };
	async function ask(engine, query) {
		if (engine === "dowse") return page.evaluate(async text => {
			const plugin = window.app.plugins.plugins.dowse;
			const start = performance.now();
			const reply = await plugin.search(text, 10);
			const ms = performance.now() - start;
			if (reply?.kind !== "results" || reply.queryBackend !== "native-cpu") throw Error("Expected native search results");
			const passage = reply.files[0]?.passages[0];
			return { ms, paths: reply.files.map(f => f.path.normalize("NFC")), line: passage?.span.start.line, endLine: passage?.span.end.line };
		}, query);
		const start = performance.now();
		const results = await store.searchVector(query, { limit: 10 });
		const ms = performance.now() - start;
		const hit = results[0];
		assert.ok(results.every(r => r.source === "vec" && r.displayPath.startsWith("vault/")));
		return { ms, paths: results.map(r => r.displayPath.slice(6).normalize("NFC")), line: hit && hit.body.slice(0, hit.chunkPos).split(/\r\n|\r|\n/).length, pos: hit?.chunkPos };
	}
	const known = new Set(notes.map(n => n.path));
	const runs = [];
	for (let pass = 0; pass <= 6; pass++) {
		for (let j = 0; j < cases.length; j++) {
			const i = (37 * j + 13 * pass) % cases.length;
			for (const engine of (pass + j) % 2 ? ["qmd", "dowse"] : ["dowse", "qmd"]) {
				const row = await ask(engine, cases[i].query);
				assert.ok(row.paths.every(p => known.has(p)));
				assert.equal(new Set(row.paths).size, row.paths.length);
				runs.push({ pass, i, engine, ...row });
			}
		}
		console.log("finished pass", pass);
		await save("samples", runs);
	}
	assert.equal((await counters()) - before, 700);
	assert.equal(qmdCalls, 700);
	await save("environment", meta);

	const extra = {}, details = [];
	for (const [k, file] of [...new Set(detailCases.map(c => c.file))].entries()) {
		const sections = [];
		for (let j = 0; j < 26; j++) {
			const distract = notes[64 + k*39 + j*5].text.split("\n\n").filter(s => s.length > 75 && !s.includes("---") && !s.startsWith("#"));
			sections.push("## Item " + (j + 1) + "\n\n" + distract.slice(0, 2).join("\n\n"));
			const target = j === 3 ? detailCases[k*2] : j === 21 ? detailCases[k*2+1] : null;
			if (target) sections.push("## " + target.heading + "\n\n" + target.answer);
		}
		const path = "Detail fixture/" + file + ".md";
		const text = "# " + file + "\n\n" + sections.join("\n\n") + "\n";
		extra[path] = text;
		for (const c of detailCases.filter(c => c.file === file)) details.push({ ...c, path, answerLine: text.slice(0, text.indexOf(c.answer)).split("\n").length });
	}
	await writeNotes(live.vault, extra);
	await index(1004, 22);
	await page.waitForFunction(() => {
		const c = window.app.plugins.plugins.dowse.status.coverage;
		return c.totalSources === 1004 && c.embeddedSources === 1004;
	}, null, { timeout: 120000 });
	const { chunkDocumentByTokens } = await import(pathToFileURL(join(qmd, "dist/store.js")));
	const { setDefaultLlamaCpp } = await import(pathToFileURL(join(qmd, "dist/llm.js")));
	setDefaultLlamaCpp(llm);
	const results = [];
	for (const c of details) for (const engine of ["dowse", "qmd"]) {
		const row = await ask(engine, c.query);
		const file = row.paths[0] === c.path;
		let contains = false;
		if (file && engine === "qmd") {
			const chunks = await chunkDocumentByTokens(extra[c.path], undefined, undefined, undefined, c.path);
			const chunk = chunks.find(x => x.pos === row.pos);
			assert.ok(chunk);
			contains = chunk.text.includes(c.answer);
		} else if (file) contains = row.endLine >= c.answerLine && row.line <= c.answerLine;
		results.push({ query: c.query, engine, expected: c.path, answerLine: c.answerLine, file, pinpoint: file && contains && row.line >= c.answerLine - 2 && row.line <= c.answerLine, ...row });
	}
	await save("details", results);
	console.log("Finished eight detail searches on both engines");
} finally {
	try { await session?.close(); } finally { await store?.close(); assert.deepEqual(await userGuard(live), guard); }
}
