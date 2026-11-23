/**
 * WS 订阅被拒收时「值不值得重订」的判据（SIGLA-1079）：只有断线算。由 `HyperliquidTransport`
 * 据此退避重 open（SIGLA-1115），消费者不自行重订。
 *
 * SDK（`@nktkas/hyperliquid@0.33.1`）对订阅的所有失败都抛同一个 `WebSocketRequestError`，
 * 不带结构化的原因码，**只能按 message 区分**——文案集中在此一处解析，别处不碰 SDK 文案：
 *
 * - 断线：`_dispatcher.js:63-70` socket `close` / `error` 时把队列里的请求 reject 为
 *   `"WebSocket connection closed"` / `"… closed before the request was sent"`。SDK 自带的
 *   resubscribe 只覆盖**已确认**的订阅（`_subscriptionManager.js` `subscribe()` 注释：
 *   「Failures before the confirmation reject the `subscribe()` promise instead」），首订未 ack
 *   时断线就得 transport 自己重订。
 *
 * 其余一律视为不可重订：服务端显式拒收（`channel:"error"` 回显请求体）、客户端限额
 * （`Cannot track more than … users` / `… channels`）、`"WebSocket connection permanently terminated"`、
 * abort——重订只会对着同一个死因刷请求（SIGLA-702）。
 *
 * 🔴 超时（`"Request timed out after N ms"`）**刻意不算**：请求已发出，SDK 回滚本地登记却不发
 * `unsubscribe`，服务端晚到的 ack 会留下孤儿订阅——重订只会撞 `"Already subscribed"`（显式拒收），
 * 白占 user-specific 订阅位。
 */
import { WebSocketRequestError } from "@nktkas/hyperliquid";

const DISCONNECT_PREFIX = "WebSocket connection closed";

export function isTransientSubscriptionFailure(error: unknown): boolean {
  if (!(error instanceof WebSocketRequestError)) return false;
  return error.message.startsWith(DISCONNECT_PREFIX);
}

const TERMINATED_PREFIX = "WebSocket connection permanently terminated";

/**
 * 连接已被永久终止（SDK `terminationSignal`）：同一 transport 上重订只会换来同一个错，不重试。
 * 已确认订阅的其余丢失（重连后重订被拒 / 超时）都值得退避重订（SIGLA-1441）。
 */
export function isPermanentConnectionTermination(error: unknown): boolean {
  if (!(error instanceof WebSocketRequestError)) return false;
  return error.message.startsWith(TERMINATED_PREFIX);
}
