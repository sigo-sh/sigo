// 解析 worker 入口（ADR-0028）：由数据通道 worker 里的本地终端引擎起，跑 wasm 版 libghostty-vt，屏幕写进 SAB。
import { startVtWorker } from "@sigo/terminal-vt/worker";

/** Worker 全局里用到的部分（web 按 DOM lib 编译，不引入 WebWorker lib）。 */
interface ParseScope {
  postMessage(message: unknown, transfer: Transferable[]): void;
  addEventListener(type: "message", listener: (event: MessageEvent<unknown>) => void): void;
}

const scope = globalThis as unknown as ParseScope;

startVtWorker({
  postMessage: (message, transfer) => scope.postMessage(message, transfer ?? []),
  onMessage: (handler) => scope.addEventListener("message", (event) => handler(event.data)),
});
