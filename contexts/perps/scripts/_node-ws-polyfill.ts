/**
 * Node 无 global WebSocket（Node 20）→ 用 `ws` 填充 globalThis，供 rews/nktkas 的 WS 工厂
 * （默认读 `globalThis.WebSocket`）在 Node 下可用。
 *
 * **必须作为 side-effect import 最先于任何 HL SDK import** 出现：ES module import 按顺序求值，
 * 把填充放进独立模块并第一个 import，才能保证它在 SDK 模块求值前装好——内联的「import 之间写
 * if」因 import 提升而失效。
 */
import WebSocketImpl from "ws";

if (typeof (globalThis as { WebSocket?: unknown }).WebSocket === "undefined") {
  (globalThis as { WebSocket?: unknown }).WebSocket = WebSocketImpl;
}
