// `@sigla/social/contract`：social 的线上形状（ADR-0319 §1）——私信 / 群 / 收件箱 / 市场群 / 申诉与系统通知的 HTTP 端点描述符、
// 三条 WS（会话 / 收件箱 / 群分片）的帧与 RPC。调用方（两壳经 social 的客户端）与实现方（apps/server 的路由与 DO）共用。
// 只许 import `zod`、`@sigla/contract-kit` 与其它 context 的 `/contract`（ESLint `contract-boundary`）。
// 同一 Worker 脚本内的 DO RPC（会话 DO → 收件箱 DO 等）同版本部署，不是跨版本线上形状，不在这里。
export * from "./base";
export * from "./card";
export * from "./channelSync";
export * from "./dm";
export * from "./inbox";
export * from "./groupViews";
export * from "./moderationViews";
export * from "./groupEndpoints";
export * from "./groupInviteEndpoints";
export * from "./groupAdminEndpoints";
export * from "./groupModerationEndpoints";
export * from "./groupSocket";
export * from "./marketGroups";
export * from "./notices";
