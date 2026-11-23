// `@sigla/notifications/contract`：推送意图的线上形状（ADR-0330 §1 / ADR-0319 §1）。生产方（bot / strategy / social /
// users 待签 / fills 流）与投递方共用；只 import zod，不带用例与仓储。

export * from "./contract/pushIntents";
export { dmReadSyncExample, pushIntentExamples } from "./contract/examples";
// 种类 → 车道（ADR-0330 §4）：生产方的 outbox sink 按它选 Queue。pushKinds 只依赖 zod。
export { PUSH_KINDS, pushLaneOf, pushLaneOfPayload } from "./domain/pushKinds";
export type { PushKind, PushLane } from "./domain/pushKinds";
// 订阅 HTTP 端点描述符（ADR-0319 §1，SIG-75）：两壳与 apps/server 共用。
export {
  NOTIFICATIONS_API_BASE,
  notificationCapabilitiesEndpoint,
  openSubscriptionEndpoint,
  revokeSubscriptionEndpoint,
  rotateSubscriptionCredentialEndpoint,
  subscriptionStatusEndpoint,
  updateSubscriptionDeviceEndpoint,
} from "./contract/subscriptions";
