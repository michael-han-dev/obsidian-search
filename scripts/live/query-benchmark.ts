import type { Page } from "playwright-core";
import type { QueryBackend, SearchOutcome } from "../../src/core/types.ts";
import { QUERIES } from "../../test/fixtures/vault.ts";
import type { StatusSnapshot } from "./harness.ts";

interface Sample {
	readonly mode: QueryBackend;
	readonly actual: QueryBackend;
	readonly pass: number;
	readonly text: string;
	readonly vectorMs: number;
	readonly rankedMs: number;
	readonly files: readonly string[];
}

declare const GPUComputePassEncoder: { prototype: { dispatchWorkgroups(x: number, y?: number, z?: number): void } };

export async function benchmarkQueries(page: Page) {
	const queries = QUERIES.map(({ text }) => text);
	const workers = await Promise.all(page.workers().map(async (worker) => ({ worker, name: await worker.evaluate(() => self.name) })));
	const webWorker = workers.find(({ name }) => name === "dowse-encoder")?.worker;
	if (!webWorker) throw new Error("The web encoder is not running");
	const dispatchCount = await webWorker.evaluateHandle(() => {
		const prototype = GPUComputePassEncoder.prototype;
		const dispatch = prototype.dispatchWorkgroups;
		let count = 0;
		prototype.dispatchWorkgroups = function (...args) {
			count++;
			return dispatch.apply(this, args);
		};
		return () => {
			prototype.dispatchWorkgroups = dispatch;
			return count;
		};
	});
	await page.evaluate(async (text) => {
		const plugin = (window as any).app.plugins.plugins.dowse;
		await plugin.search(text, 10, "web");
	}, queries[0]!);
	const gpuDispatches = await dispatchCount.evaluate((stop) => stop());
	await dispatchCount.dispose();
	const result = await page.evaluate(async (texts) => {
		const w = window as unknown as { app: { plugins: { plugins: { dowse: {
			search(text: string, limit: number, mode?: "web"): Promise<SearchOutcome | null>;
			status: StatusSnapshot;
		} } } } };
		const plugin = w.app.plugins.plugins.dowse;
		const ask = async (mode: QueryBackend, text: string, pass: number): Promise<Sample> => {
			const started = performance.now();
			const result = await plugin.search(text, 10, mode === "web" ? mode : undefined);
			const rankedMs = performance.now() - started;
			if (result?.kind !== "results") throw new Error(`${mode} returned ${result?.kind} for ${text}`);
			return { mode, actual: result.queryBackend, pass, text, vectorMs: result.timings.embedMs, rankedMs, files: result.files.map(({ path }) => path) };
		};
		for (const text of texts) {
			await ask("web", text, -1);
			await ask("native-cpu", text, -1);
		}
		await new Promise((resolve) => setTimeout(resolve, 20));
		const before = plugin.status.counters.queryInferences;
		const samples: Sample[] = [];
		for (let pass = 0; pass < 6; pass++) {
			const modes: QueryBackend[] = pass % 2 === 0 ? ["native-cpu", "web"] : ["web", "native-cpu"];
			for (const mode of modes) for (const text of texts) samples.push(await ask(mode, text, pass));
		}
		await new Promise((resolve) => setTimeout(resolve, 20));
		return { samples, inferences: plugin.status.counters.queryInferences - before, native: plugin.status.nativeQuery };
	}, queries);
	const reference = new Map(result.samples.filter(({ mode, pass }) => mode === "web" && pass === 0).map(({ text, files }) => [text, JSON.stringify(files)]));
	const rankingMismatches = result.samples.filter(({ text, files }) => reference.get(text) !== JSON.stringify(files));
	const backendMismatches = result.samples.filter(({ mode, actual }) => mode !== actual);
	const percentiles = (values: number[]) => {
		const sorted = [...values].sort((a, b) => a - b);
		return { p50: sorted[Math.ceil(sorted.length * 0.5) - 1]!, p95: sorted[Math.ceil(sorted.length * 0.95) - 1]! };
	};
	const summarize = (mode: QueryBackend) => {
		const samples = result.samples.filter((sample) => sample.mode === mode);
		const passes = [...new Set(samples.map(({ pass }) => pass))];
		return {
			n: samples.length,
			vector: percentiles(samples.map(({ vectorMs }) => vectorMs)),
			ranked: percentiles(samples.map(({ rankedMs }) => rankedMs)),
			passes: passes.map((pass) => percentiles(samples.filter((sample) => sample.pass === pass).map(({ rankedMs }) => rankedMs)).p50),
		};
	};
	return {
		...result,
		gpuDispatches,
		rankingMismatches,
		backendMismatches,
		nativeCpu: summarize("native-cpu"),
		web: summarize("web"),
	};
}
