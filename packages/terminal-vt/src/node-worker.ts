// Node worker_threads 的解析 worker 入口（测试与工具用）。
import { parentPort } from "node:worker_threads";

import { startVtWorker } from "./worker.ts";

const port = parentPort;
if (!port) throw new Error("node-worker can only run inside worker_threads.");
startVtWorker({
  postMessage: (message, transfer) => port.postMessage(message, (transfer ?? []) as never),
  onMessage: (handler) => port.on("message", handler),
});
