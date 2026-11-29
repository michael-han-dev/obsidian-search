import WORKER_SOURCE from "virtual:worker-source";
import type { Coverage, IndexGeneration, ModelState, ParsedQuery, QueryBackend, QueryGeneration, SearchResponse } from "../core/types.ts";
import type { Counters, FromWorker, ProbeRequest, ProbeResult, ToWorker } from "../worker/protocol.ts";
import { NativeQueryEncoder, type NativeStatus } from "./native-query.ts";

export interface EngineStatus {
	readonly model: ModelState;
	readonly coverage: Coverage;
	readonly indexGeneration: IndexGeneration;
	readonly counters: Counters;
	readonly nativeQuery: NativeStatus;
	readonly queryBackend: QueryBackend | null;
}

export interface EngineClientOptions {
	readonly root: string;
	readonly idleMs: number;
	readonly onSnapshot: (meta: string, vectors: Float32Array) => Promise<void>;
	readonly onNeedModel: () => void;
}

export class EngineClient {
	private readonly native: NativeQueryEncoder;
	private nativeModel: string | null = null;
	private stopped = false;
	private snapshotWrites: Promise<void> = Promise.resolve();
	private readonly worker: Worker;
	private readonly listeners = new Set<(status: EngineStatus) => void>();
	private generation = 0;
	private waiting: { readonly generation: number; readonly resolve: (response: SearchResponse | null) => void } | null = null;
	private disposed: (() => void) | null = null;
	private probing: { resolve: (result: ProbeResult) => void; reject: (error: Error) => void } | null = null;
	private crashed = false;
	status: EngineStatus = {
		model: { kind: "model-needed" },
		coverage: { embeddedSources: 0, totalSources: 0 },
		indexGeneration: 0 as IndexGeneration,
		nativeQuery: { kind: "idle" },
		queryBackend: null,
		counters: { passageInferences: 0, queryInferences: 0, sessionsCreated: 0, sessionsLive: 0, slowestPassageMs: 0, passageMsHistogram: [] },
	};

	constructor(options: EngineClientOptions) {
		this.native = new NativeQueryEncoder(options.root, options.idleMs, () => this.setStatus({ ...this.status, nativeQuery: this.native.status }));
		this.status = { ...this.status, nativeQuery: this.native.status };
		const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }));
		this.worker = new Worker(url, { name: "dowse-engine" });
		URL.revokeObjectURL(url);
		this.worker.addEventListener("error", (event) => {
			event.preventDefault();
			this.crashed = true;
			this.cancel();
			this.probing?.reject(new Error("The search engine stopped"));
			this.probing = null;
			void this.native.dispose();
			this.setStatus({ ...this.status, model: { kind: "failed", message: `The search engine stopped unexpectedly: ${event.message || "unknown error"}`, retry: "restart" } });
		});
		this.worker.addEventListener("message", (event: MessageEvent<FromWorker>) => {
			if (this.crashed || (this.stopped && event.data.type !== "disposed")) return;
			const message = event.data;
			switch (message.type) {
				case "state":
					this.setStatus({ ...this.status, model: message.model, coverage: message.coverage, indexGeneration: message.indexGeneration, counters: message.counters });
					return;
				case "need-model":
					options.onNeedModel();
					return;
				case "response": {
					const waiting = this.waiting;
					if (waiting?.generation === message.response.generation) {
						this.waiting = null;
						waiting.resolve(message.response);
						if (message.response.kind === "results" && this.status.queryBackend !== message.response.queryBackend) {
							this.setStatus({ ...this.status, queryBackend: message.response.queryBackend });
						}
					}
					return;
				}
				case "snapshot":
					this.snapshotWrites = this.snapshotWrites
						.then(() => options.onSnapshot(message.meta, message.vectors))
						.catch((error: unknown) => console.error("Could not save the Dowse index", error));
					return;
				case "disposed":
					this.disposed?.();
					return;
				case "native-embed":
					void this.embedNative(message.id, message.input);
					return;
				case "probed": {
					const pending = this.probing;
					this.probing = null;
					if ("error" in message.result) pending?.reject(new Error(message.result.error));
					else pending?.resolve(message.result);
					return;
				}
				default: {
					const unhandled: never = message;
					throw new Error(`Unknown worker message ${JSON.stringify(unhandled)}`);
				}
			}
		});
	}

	private setStatus(status: EngineStatus): void {
		this.status = status;
		for (const listener of this.listeners) listener(status);
	}

	post(message: ToWorker, transfer: Transferable[] = []): void {
		this.worker.postMessage(message, transfer);
	}

	onStatus(listener: (status: EngineStatus) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	loadModel(modelPath: string, model: Uint8Array, vocab: string, idleMs: number): void {
		this.nativeModel = modelPath;
		this.post({
			type: "load-model", model, vocab, idleMs,
			nativeQueries: this.native.status.kind !== "unavailable",
		}, [model.buffer]);
	}

	private async embedNative(id: number, input: Int32Array): Promise<void> {
		const vector = this.nativeModel && !this.stopped
			? await this.native.embed(this.nativeModel, id, input).catch(() => null)
			: null;
		if (!this.stopped && !this.crashed) this.post({ type: "native-result", id, vector }, vector ? [vector.buffer] : []);
	}

	probe(texts: readonly string[], inputs: readonly (readonly number[])[], backend: QueryBackend = "web"): Promise<ProbeResult> {
		return this.runProbe({ kind: "reference", texts, inputs, backend });
	}

	probeQueries(texts: readonly string[], backend: QueryBackend): Promise<ProbeResult> {
		return this.runProbe({ kind: "query", texts, backend });
	}

	private runProbe(request: ProbeRequest): Promise<ProbeResult> {
		if (this.crashed || this.stopped || this.probing) return Promise.reject(new Error("The search engine cannot accept a probe"));
		return new Promise((resolve, reject) => {
			this.probing = { resolve, reject };
			this.post({ type: "probe", request });
		});
	}

	search(query: ParsedQuery, limit: number, backend?: "web"): Promise<SearchResponse | null> {
		this.cancel();
		if (this.crashed || this.stopped) return Promise.resolve(null);
		const generation = ++this.generation;
		return new Promise((resolve) => {
			this.waiting = { generation, resolve };
			this.post({ type: "search", request: { generation: generation as QueryGeneration, query, limit, ...(backend ? { backend } : {}) } });
		});
	}

	cancel(): void {
		this.waiting?.resolve(null);
		this.waiting = null;
	}

	async dispose(): Promise<void> {
		this.stopped = true;
		this.cancel();
		this.probing?.reject(new Error("The search engine stopped"));
		this.probing = null;
		this.listeners.clear();
		await Promise.all([this.native.dispose(), this.snapshotWrites]);
		if (this.crashed) return this.worker.terminate();
		const acknowledged = new Promise<void>((resolve) => (this.disposed = resolve));
		this.post({ type: "dispose" });
		await Promise.race([acknowledged, new Promise((resolve) => setTimeout(resolve, 2000))]);
		this.worker.terminate();
	}
}
