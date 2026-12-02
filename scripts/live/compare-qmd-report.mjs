// Usage: node scripts/live/compare-qmd-report.mjs dev-assets/search-100/run-...
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const dir = process.argv[2];
assert.ok(dir, "Pass a completed compare-qmd run directory");
const read = async name => JSON.parse(await readFile(join(dir, name + ".json"), "utf8"));
const [cases, rows, details] = await Promise.all(["judgments", "samples", "details"].map(read));
const engines = ["dowse", "qmd"];
const samples = rows.filter(r => r.pass > 0);
const percentile = (numbers, p) => numbers.toSorted((a,b) => a-b)[Math.ceil(numbers.length*p)-1];
const rank = r => r.paths.findIndex(path => cases[r.i].relevant.includes(path)) + 1;
assert.equal(cases.length, 100);
assert.equal(samples.length, 1200);
assert.equal(details.length, 16);
const perQuery = cases.map((c,i) => {
	const result = { group: c.group, query: c.query, acceptable: c.relevant.length };
	for (const engine of engines) {
		const runs = samples.filter(r => r.i === i && r.engine === engine);
		assert.equal(new Set(runs.map(r => r.pass)).size, 6);
		assert.equal(runs.length, 6);
		result[engine] = { rank: rank(runs[0]), first: runs[0].paths[0] ?? null,
			stableFiles: runs.every(r => JSON.stringify(r.paths) === JSON.stringify(runs[0].paths)), stableRank: runs.every(r => rank(r) === rank(runs[0])) };
	}
	return result;
});
const summary = {};
for (const engine of engines) {
	const timed = samples.filter(r => r.engine === engine);
	const ms = timed.map(r => r.ms);
	const passP50s = Array.from({length:6}, (_,i) => percentile(timed.filter(r => r.pass===i+1).map(r => r.ms),.5));
	const quality = {};
	for (const group of ["All", ...new Set(cases.map(c => c.group))]) {
		const bank = perQuery.filter(c => group === "All" || c.group === group);
		const ranks = bank.map(c => c[engine].rank);
		quality[group] = { n: bank.length, top1: ranks.filter(r => r===1).length, top3: ranks.filter(r => r>0 && r<=3).length, top10: ranks.filter(Boolean).length };
	}
	const d = details.filter(r => r.engine === engine);
	summary[engine] = { quality, p50:percentile(ms,.5), p95:percentile(ms,.95), passP50s,
		empty:timed.filter(r => !r.paths.length).length, unstableRanks:perQuery.filter(c=>!c[engine].stableRank).length,
		unstableFileLists:perQuery.filter(c=>!c[engine].stableFiles).length, detailNote:d.filter(r=>r.file).length, detailJump:d.filter(r=>r.pinpoint).length };
}
summary.paired = {};
for (const c of perQuery) {
	const outcome = c.dowse.rank===1 ? (c.qmd.rank===1 ? "both" : "dowseOnly") : (c.qmd.rank===1 ? "qmdOnly" : "neither");
	summary.paired[outcome] = (summary.paired[outcome] ?? 0) + 1;
}
await writeFile(join(dir, "per-query.json"), JSON.stringify(perQuery, null, 1));
await writeFile(join(dir, "summary.json"), JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1));
