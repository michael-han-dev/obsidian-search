import type { Coverage, IndexGeneration, ModelState, QueryBackend, SearchRequest, SearchResponse, SourceFile } from "../core/types.ts";

export interface Counters {
	readonly passageInferences: number;
	readonly queryInferences: number;
	readonly sessionsCreated: number;
	readonly sessionsLive: number;
	readonly slowestPassageMs: number;
	// Passage inferences by duration in 10 ms steps; the last entry counts everything slower.
	readonly passageMsHistogram: readonly number[];
}

export type ProbeRequest =
	| { readonly kind: "reference"; readonly texts: readonly string[]; readonly inputs: readonly (readonly number[])[]; readonly backend: QueryBackend }
	| { readonly kind: "query"; readonly texts: readonly string[]; readonly backend: QueryBackend };

export interface ProbeResult {
	readonly ids: readonly (readonly number[])[];
	readonly vectors: readonly Float32Array[];
}

export type ToWorker =
	| { readonly type: "restore"; readonly meta: string; readonly vectors: Float32Array }
	| { readonly type: "load-model"; readonly model: Uint8Array; readonly vocab: string; readonly idleMs: number; readonly nativeQueries: boolean }
	| { readonly type: "model-unavailable" }
	| { readonly type: "sync"; readonly files: readonly SourceFile[]; readonly removed: readonly string[]; readonly complete: boolean }
	| { readonly type: "search"; readonly request: SearchRequest }
	| { readonly type: "dispose" }
	| { readonly type: "native-result"; readonly id: number; readonly vector: Float32Array | null }
	| { readonly type: "probe"; readonly request: ProbeRequest };

export type FromWorker =
	| { readonly type: "state"; readonly model: ModelState; readonly coverage: Coverage; readonly indexGeneration: IndexGeneration; readonly counters: Counters }
	| { readonly type: "need-model" }
	| { readonly type: "response"; readonly response: SearchResponse }
	| { readonly type: "snapshot"; readonly meta: string; readonly vectors: Float32Array }
	| { readonly type: "disposed" }
	| { readonly type: "native-embed"; readonly id: number; readonly input: Int32Array }
	| { readonly type: "probed"; readonly result: ProbeResult | { readonly error: string } };

export type ToEncoder = { readonly type: "load"; readonly model: Uint8Array } | { readonly type: "embed"; readonly input: Int32Array };

export type FromEncoder =
	| { readonly type: "loaded" }
	| { readonly type: "embedded"; readonly vector: Float32Array }
	| { readonly type: "error"; readonly message: string };
