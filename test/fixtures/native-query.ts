export const NATIVE_QUERY_FILES = [
	"ONNX-Runtime-LICENSE.txt",
	"ONNX-Runtime-ThirdPartyNotices.txt",
	"dowse-query-ort",
	"libonnxruntime.1.dylib",
] as const;

export const LONG_QUERY = "watering tomato seedlings after a frost ".repeat(100).trim();
export const QUERY_DIMENSIONS = 384;
export const QUERY_TOKEN_LIMIT = 512;
export const QUERY_VECTOR_TOLERANCE = 1e-5;
export const QUERY_NORM_TOLERANCE = 0.001;
export const QUERY_COSINE_MIN = 0.999999;
