import { createHash } from "node:crypto";
import { access, constants, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { NATIVE_QUERY_EXECUTABLE, type NativePayload } from "../core/native-query.ts";
import { fileSha256 } from "./model-files.ts";

const decompress = promisify(gunzip);
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

export async function installNativePayload(root: string, payload: NativePayload, signal: AbortSignal): Promise<string> {
	const parent = join(root, "native");
	const digest = sha256(payload.files.map((file) => file.sha256).join(","));
	const target = join(parent, `ort-${payload.version}-${digest}`);
	const verify = async (dir: string): Promise<void> => {
		for (const file of payload.files) {
			const path = join(dir, file.name);
			if ((await fileSha256(path)) !== file.sha256) throw new Error(`Packaged native file failed verification: ${file.name}`);
			if (file.executable) await access(path, constants.X_OK);
		}
	};
	try {
		await verify(target);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		signal.throwIfAborted();
		await mkdir(parent, { recursive: true, mode: 0o700 });
		const staging = await mkdtemp(join(parent, ".install-"));
		try {
			for (const file of payload.files) {
				signal.throwIfAborted();
				const bytes = await decompress(Buffer.from(file.gzip, "base64"));
				if (sha256(bytes) !== file.sha256) throw new Error(`Packaged native file failed verification: ${file.name}`);
				await writeFile(join(staging, file.name), bytes, { mode: file.executable ? 0o700 : 0o600 });
			}
			signal.throwIfAborted();
			try {
				await rename(staging, target);
			} catch (renameError) {
				if (!["EEXIST", "ENOTEMPTY"].includes((renameError as NodeJS.ErrnoException).code ?? "")) throw renameError;
				await verify(target);
			}
		} finally {
			await rm(staging, { recursive: true, force: true });
		}
	}
	signal.throwIfAborted();
	return join(target, NATIVE_QUERY_EXECUTABLE);
}
