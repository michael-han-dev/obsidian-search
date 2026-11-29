export interface NativeFile {
	readonly name: string;
	readonly sha256: string;
	readonly gzip: string;
	readonly executable: boolean;
}

export interface NativePayload {
	readonly version: string;
	readonly files: readonly NativeFile[];
}

export const NATIVE_QUERY_EXECUTABLE = "dowse-query-ort";
