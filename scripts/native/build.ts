import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { NATIVE_QUERY_EXECUTABLE, type NativeFile, type NativePayload } from "../../src/core/native-query.ts";

const VERSION = "1.32.0";
const SOURCE = `https://cdn.jsdelivr.net/gh/microsoft/onnxruntime@v${VERSION}/include/onnxruntime/core`;
const WHEEL = "https://files.pythonhosted.org/packages/6f/a4/480cd367bc135dd9951c89d461cc6af6be9302cd2ce91e231f6cb0e7ee1b/onnxruntime-1.32.0-cp312-cp312-macosx_14_0_arm64.whl";
const HEADERS = {
	"session/onnxruntime_c_api.h": "4a8df643e1667147db6a9de16570aac452cc17fb2423984530c964363d6ff5f8",
	"session/onnxruntime_cxx_api.h": "ff6d027e767d8249942c075789aedbb0a2bbeef826cb87064a276c5abf4fa265",
	"session/onnxruntime_cxx_inline.h": "58f9c4ca7a329fc398743fde87bfa16d3f768f0de6c30fca5532c2787a9dbeb0",
	"session/onnxruntime_ep_c_api.h": "7ca769301114baeb8cb7e0aed901b44a0b3726079fd908daada68fb47bd33bb2",
	"session/onnxruntime_error_code.h": "5ce3b054e798eced8d14f5b86e98692fd33470463f96194ce0700a2d53dd8721",
	"session/onnxruntime_float16.h": "88b242845d25981633a0bbd1c148e273cf8bfb016ea3f57c4af41a06530f72b0",
	"providers/cpu/cpu_provider_factory.h": "0de52d129c718c07ee71a16b4953d8d483df019746a11caad77a0650a2f4ed47",
};

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function download(url: string, expected: string): Promise<Buffer<ArrayBuffer>> {
	const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
	if (!response.ok) throw new Error(`Could not download ${url}: HTTP ${response.status}`);
	const bytes = Buffer.from(await response.arrayBuffer());
	if (sha256(bytes) !== expected) throw new Error(`Checksum mismatch for ${url}`);
	return bytes;
}

export async function buildNativeQuery(): Promise<NativePayload | null> {
	if (process.platform !== "darwin" || process.arch !== "arm64") {
		if (process.env.DOWSE_REQUIRE_NATIVE === "1") throw new Error("Building the release requires native arm64 Node and Xcode tools on macOS.");
		return null;
	}
	const cache = resolve("dev-assets", "native-build", VERSION);
	await mkdir(cache, { recursive: true });
	const work = await mkdtemp(join(cache, "build-"));
	try {
		async function source(name: string, url: string, hash: string): Promise<void> {
			const cached = join(cache, name);
			let bytes = await readFile(cached).catch(() => null);
			if (!bytes || sha256(bytes) !== hash) {
				bytes = await download(url, hash);
				const staging = join(work, `.${name}`);
				await writeFile(staging, bytes);
				await rename(staging, cached);
			}
			await writeFile(join(work, name), bytes);
		}
		await Promise.all([
			source("ort.whl", WHEEL, "d52510bbbcc880c13b826f7d75cdf33ac5cf0bb864d960000fc29ce73f0cb83e"),
			...Object.entries(HEADERS).map(([path, hash]) => source(path.split("/").at(-1)!, `${SOURCE}/${path}`, hash)),
		]);
		const library = "libonnxruntime.1.dylib";
		const resources = {
			[library]: `onnxruntime/capi/libonnxruntime.${VERSION}.dylib`,
			"ONNX-Runtime-LICENSE.txt": "onnxruntime/LICENSE",
			"ONNX-Runtime-ThirdPartyNotices.txt": "onnxruntime/ThirdPartyNotices.txt",
		};
		for (const [name, entry] of Object.entries(resources)) {
			await writeFile(join(work, name), execFileSync("/usr/bin/unzip", ["-p", join(work, "ort.whl"), entry], { maxBuffer: 64 * 1024 * 1024 }));
		}
		const helper = join(work, NATIVE_QUERY_EXECUTABLE);
		execFileSync("/usr/bin/xcrun", [
			"clang++", "-std=c++17", "-O3", "-Wall", "-Wextra", "-Werror", "-mmacosx-version-min=14.0",
			"-arch", "arm64", `-DDOWSE_ORT_VERSION="${VERSION}"`, "-I", work, "scripts/native/query.cc",
			join(work, library), "-Wl,-rpath,@loader_path", "-o", helper,
		], { stdio: "inherit" });
		execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", "--identifier", NATIVE_QUERY_EXECUTABLE, helper]);
		for (const path of [helper, join(work, library)]) execFileSync("/usr/bin/codesign", ["--verify", "--strict", path]);
		const files: NativeFile[] = [];
		for (const name of [NATIVE_QUERY_EXECUTABLE, ...Object.keys(resources)]) {
			const bytes = await readFile(join(work, name));
			files.push({ name, sha256: sha256(bytes), gzip: gzipSync(bytes, { level: 9 }).toString("base64"), executable: name === NATIVE_QUERY_EXECUTABLE });
		}
		console.log(`native ONNX Runtime ${VERSION}: ${files.reduce((sum, file) => sum + file.gzip.length, 0)} base64 bytes`);
		return { version: VERSION, files };
	} finally {
		await rm(work, { recursive: true, force: true });
	}
}
