import { ENCODER } from "../core/encoder-spec.ts";
import { Engine } from "./engine.ts";
import type { FromWorker, ToWorker } from "./protocol.ts";
import { createWorkerEncoder } from "./remote-encoder.ts";

interface WorkerScope {
	postMessage(message: FromWorker, transfer: Transferable[]): void;
	addEventListener(type: "message", listener: (event: MessageEvent<ToWorker>) => void): void;
}

const scope = self as unknown as WorkerScope;

let nextId = 0;
let nativeRequest: { readonly id: number; readonly resolve: (vector: Float32Array | null) => void } | null = null;

const engine = new Engine({
	spec: ENCODER,
	post: (message, transfer) => scope.postMessage(message, transfer ?? []),
	createEncoder: createWorkerEncoder,
	embedNative(input) {
		return new Promise((resolve) => {
			const id = (nextId % 0xffffffff) + 1;
			nextId = id;
			nativeRequest = { id, resolve };
			const tokens = Int32Array.from(input);
			scope.postMessage({ type: "native-embed", id, input: tokens }, [tokens.buffer]);
		});
	},
});

scope.addEventListener("message", ({ data }) => {
	if (data.type === "native-result") {
		if (nativeRequest?.id === data.id) {
			nativeRequest.resolve(data.vector);
			nativeRequest = null;
		}
		return;
	}
	engine.handle(data);
});
