// Node 侧：读包内的 wasm、把 worker_threads 接成解析 worker 端口。只在 Node（测试、工具）里用。
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";

import type { WorkerPort } from "./engine.ts";

/** 包内 wasm 的路径：构建产物在 dist/ 旁，源码运行（测试）时去 dist/ 找；都没有时为 undefined。 */
export function vtWasmPath(): string | undefined {
  for (const candidate of [
    new URL("./ghostty-vt.wasm", import.meta.url),
    new URL("../dist/ghostty-vt.wasm", import.meta.url),
  ]) {
    const path = fileURLToPath(candidate);
    if (existsSync(path)) return path;
  }
  return undefined;
}

/** 编译包内（或给定路径）的 wasm。 */
export async function loadVtModule(
  path: string | undefined = vtWasmPath(),
): Promise<WebAssembly.Module> {
  if (!path)
    throw new Error(
      "Could not find ghostty-vt.wasm: build @sigo/terminal-vt first (pnpm --filter @sigo/terminal-vt build).",
    );
  return WebAssembly.compile(readFileSync(path));
}

/** 用 worker_threads 起一个解析 worker（默认是包内的 node-worker 入口）。 */
export function nodeWorkerPort(
  script: URL = new URL(
    import.meta.url.endsWith(".ts") ? "./node-worker.ts" : "./node-worker.js",
    import.meta.url,
  ),
): WorkerPort {
  const worker = new Worker(script);
  return {
    postMessage: (message, transfer) => worker.postMessage(message, (transfer ?? []) as never),
    listen: (handler) => {
      worker.on("message", handler);
      worker.on("error", (error: unknown) =>
        handler({ t: "crash", reason: error instanceof Error ? error.message : String(error) }),
      );
    },
    terminate: () => {
      void worker.terminate();
    },
  };
}
