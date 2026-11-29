import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { open } from "node:fs/promises";
import { release } from "node:os";
import pack from "virtual:native-query";
import { ENCODER } from "../core/encoder-spec.ts";
import { fileSha256 } from "./model-files.ts";
import { installNativePayload } from "./native-payload.ts";

export type NativeStatus =
	| { readonly kind: "idle" }
	| { readonly kind: "starting" }
	| { readonly kind: "live"; readonly pid: number; readonly version: string }
	| { readonly kind: "unavailable"; readonly reason: string };

class NativeProcess {
	readonly closed: Promise<string>;
	readonly child: ChildProcessWithoutNullStreams;
	private pending: {
		readonly id: number;
		readonly resolve: (reply: Buffer) => void;
		readonly reject: (error: Error) => void;
	} | null = null;
	private output: Buffer = Buffer.alloc(0);
	private stderr = "";
	private failure = "";

	constructor(child: ChildProcessWithoutNullStreams) {
		this.child = child;
		this.closed = new Promise((resolve) => child.once("close", (code, signal) => {
			const detail = this.failure || this.stderr.trim() || `exit ${signal ?? code}`;
			const reason = `Native ONNX Runtime stopped: ${detail}`;
			this.failure = reason;
			this.pending?.reject(new Error(reason));
			this.pending = null;
			resolve(reason);
		}));
		child.on("error", (error) => this.fail(error.message));
		child.stdin.on("error", (error) => this.fail(error.message));
		child.stdout.on("error", (error) => this.fail(error.message));
		child.stderr.on("data", (chunk: Buffer) => {
			this.stderr = (this.stderr + chunk.toString()).slice(-2048);
		});
		child.stdout.on("data", (chunk: Buffer) => this.receive(chunk));
	}

	private fail(reason: string): void {
		if (this.failure) return;
		this.failure = reason;
		this.pending?.reject(new Error(reason));
		this.pending = null;
		this.child.kill("SIGKILL");
	}

	private receive(chunk: Buffer): void {
		const pending = this.pending;
		if (!pending) return this.fail("Unexpected native reply");
		const expected = pending.id === 0 ? 4 : 4 * (1 + ENCODER.dimensions);
		if (this.output.length + chunk.length > expected) return this.fail("Oversized native reply");
		this.output = this.output.length === 0 ? chunk : Buffer.concat([this.output, chunk]);
		if (this.output.length < expected) return;
		if (this.output.readUInt32LE() !== pending.id) return this.fail("Mismatched native reply");
		const reply = this.output;
		this.pending = null;
		this.output = Buffer.alloc(0);
		pending.resolve(reply);
	}

	async exchange(id: number, request?: Buffer): Promise<Buffer> {
		if (this.failure) throw new Error(this.failure);
		if (this.pending) throw new Error("A native query is already running");
		const timer = setTimeout(() => this.fail("Native ONNX Runtime timed out"), 30_000);
		try {
			return await new Promise<Buffer>((resolve, reject) => {
				this.pending = { id, resolve, reject };
				if (request) this.child.stdin.write(request);
			});
		} finally {
			clearTimeout(timer);
		}
	}

	async stop(): Promise<void> {
		this.child.kill("SIGKILL");
		await this.closed;
	}
}

export class NativeQueryEncoder {
	private readonly abort = new AbortController();
	private starting: Promise<NativeProcess> | null = null;
	private closing: Promise<void> | null = null;
	private helper: NativeProcess | null = null;
	private timer: ReturnType<typeof setTimeout> | null = null;
	private readonly root: string;
	private readonly idleMs: number;
	private readonly onStatus: () => void;
	status: NativeStatus;

	constructor(root: string, idleMs: number, onStatus: () => void) {
		this.root = root;
		this.idleMs = idleMs;
		this.onStatus = onStatus;
		this.status = process.platform !== "darwin" || process.arch !== "arm64"
			? { kind: "unavailable", reason: "Native queries require Apple Silicon" }
			: Number.parseInt(release(), 10) < 23
				? { kind: "unavailable", reason: "Native queries require macOS 14 or newer" }
				: !pack
					? { kind: "unavailable", reason: "This build has no native query helper" }
					: { kind: "idle" };
	}

	private update(status: NativeStatus): void {
		this.status = status;
		this.onStatus();
	}

	private async start(modelPath: string): Promise<NativeProcess> {
		const payload = pack;
		if (!payload) throw new Error("This build has no native query helper");
		this.update({ kind: "starting" });
		await this.closing;
		this.abort.signal.throwIfAborted();
		const model = await open(modelPath, "r");
		try {
			if ((await fileSha256(model)) !== ENCODER.model.sha256) throw new Error("The native query model failed SHA-256 verification");
			const executable = await installNativePayload(this.root, payload, this.abort.signal);
			this.abort.signal.throwIfAborted();
			// The helper reads from the verified descriptor even if the installed path is replaced.
			const child = spawn(executable, [], { env: {}, stdio: ["pipe", "pipe", "pipe", model.fd] }) as ChildProcessWithoutNullStreams;
			const helper = new NativeProcess(child);
			this.helper = helper;
			void helper.closed.then((reason) => {
				if (this.helper !== helper) return;
				this.helper = null;
				this.update({ kind: "unavailable", reason });
			});
			await helper.exchange(0);
			this.abort.signal.throwIfAborted();
			if (!child.pid) throw new Error("Native helper did not start");
			this.update({ kind: "live", pid: child.pid, version: payload.version });
			return helper;
		} finally {
			await model.close();
		}
	}

	async embed(modelPath: string, id: number, tokens: Int32Array): Promise<Float32Array> {
		this.abort.signal.throwIfAborted();
		if (this.status.kind === "unavailable") throw new Error(this.status.reason);
		if (this.timer) clearTimeout(this.timer);
		try {
			if (tokens.length < 2 || tokens.length > ENCODER.maxTokens) throw new Error("Invalid native query length");
			const helper = this.helper && this.status.kind === "live" ? this.helper : await (this.starting = this.start(modelPath));
			const request = Buffer.allocUnsafe(4 * (2 + tokens.length));
			request.writeUInt32LE(id);
			request.writeUInt32LE(tokens.length, 4);
			for (let i = 0; i < tokens.length; i++) request.writeUInt32LE(tokens[i]!, 8 + 4 * i);
			const reply = await helper.exchange(id, request);
			const vector = new Float32Array(ENCODER.dimensions);
			let squared = 0;
			for (let i = 0; i < vector.length; i++) {
				const value = reply.readFloatLE(4 + 4 * i);
				vector[i] = value;
				squared += value * value;
			}
			if (!Number.isFinite(squared) || Math.abs(squared - 1) > 0.002) throw new Error("Invalid native query vector");
			if (!this.abort.signal.aborted) this.timer = setTimeout(() => void this.release(), this.idleMs);
			return vector;
		} catch (error) {
			if (!this.abort.signal.aborted) {
				this.update({ kind: "unavailable", reason: error instanceof Error ? error.message : String(error) });
				await this.release();
			}
			throw error;
		} finally {
			this.starting = null;
		}
	}

	private async release(): Promise<void> {
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
		const helper = this.helper;
		this.helper = null;
		const closing = helper ? helper.stop() : this.closing;
		this.closing = closing;
		await closing;
		if (this.closing === closing) this.closing = null;
		if (!this.helper && this.status.kind === "live") this.update({ kind: "idle" });
	}

	async dispose(): Promise<void> {
		this.abort.abort();
		await this.release();
		await this.starting?.catch(() => {});
	}
}
