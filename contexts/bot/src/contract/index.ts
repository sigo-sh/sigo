// `@sigla/bot/contract`：apps/bot 核心面的线上形状（ADR-0319 §1）——路由版本前缀、聊天 WebSocket、bot / Run / 确认卡 / 所有者 /
// 配额 / 用量 / 画像端点与 server → bot 的 `SessionRevokeRpc` 契约，调用方（两壳 / apps/server）与实现方（apps/bot）共用。
// 能力 context 的端点契约住各自的 `/contract`（model-access / connectors / skills / routines / execution-target），apps/bot 统一挂在
// `/v1` 下；委托与交易策略归 `@sigla/trade-execution/contract`（apps/execution）。只许 import `zod`、`@sigla/contract-kit` 与其它
// context 的 `/contract`（ESLint `contract-boundary`；核心引能力契约见 ADR-0363 §7）。strategy 的 RPC 住 `@sigla/strategy/contract`。
export {
  BOT_API_BASE,
  BOT_DRIVE_PICKER_PATH,
  BOT_OAUTH_CALLBACK_PATH,
  BOT_TELEGRAM_WEBHOOK_PATH,
} from "./base";
export { BOT_SOCKET_PATH, botChatSocket, CHAT_FRAME } from "./sockets";
export { sessionRevokeRpcContract, type SessionRevokeRpcContract } from "./sessionRevokeRpc";
export * from "./accountEndpoints";
export * from "./accountViews";
export * from "./profileEndpoints";
export * from "./botEndpoints";
export * from "./botInputs";
export * from "./botViews";
