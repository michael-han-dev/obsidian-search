declare module "virtual:ort-wasm" {
	const gzipBase64: string;
	export default gzipBase64;
}

declare module "virtual:encoder-source" {
	const source: string;
	export default source;
}

declare module "virtual:worker-source" {
	const source: string;
	export default source;
}

declare module "virtual:native-query" {
	const payload: import("./core/native-query.ts").NativePayload | null;
	export default payload;
}
