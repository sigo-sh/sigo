// 审计事件（ADR-0218 §8）：写管线每段一条 + 所有者级的 kill switch / 策略变化，只追加。只记 venue 单号作引用，不作金融权威（ADR-0083）；不含 key 材料。

export const AUDIT_STAGES = [
  "intent_created",
  "quoted",
  "gated",
  "approved",
  "denied",
  "expired",
  "requoted",
  "submitted",
  "settled",
  "unresolved",
  "recovered",
  // 所有者级（bot_id 为空，SIGLA-1833）
  "kill_switch",
  "policy_changed",
  // 云电脑重置 / 封禁（ADR-0258 §2，SIGLA-2206 / 2207）：所有者级，重置记触发 client，封禁记方向与理由码。
  "computer_reset",
  "computer_banned",
  // 桌面节点（ADR-0271 §2 经 ADR-0274 §13 / 0277 §11 修订，SIGLA-2260）：所有者级，`bot_id` 为空。接入 / 移除 / 远程关开关
  // 由 DO 写；信任与审批手机的「加」由镜像差异推出；事故由遥测推出。
  "desktop_node_enrolled",
  "desktop_node_removed",
  "desktop_node_disabled",
  "desktop_trust_changed",
  "desktop_approver_changed",
  "desktop_security_incident",
  // 已加载集移出（ADR-0294 §6，SIGLA-2388）：bot 级、无审批。`detail.reason` = `lru`（限额淘汰）/ `grant_reduced`（授予下调）。
  "tool_unloaded",
  // 连接生命周期（ADR-0299 §6，SIGLA-2398；所有者级、`bot_id` 为空）。只记 id、connector、级别与 client，不记别名、对方账号与
  // 任何内容。不在连接页展示；厂商撤销失败不告诉所有者（ADR-0295 §8）：
  // - `connection_created`（新连接落地）· `connection_reauthorized`（重新授权原连接，含新增 scope）；
  // - `connection_disconnected`（SIGLA-2393 起）：失去访问的 bot 数、厂商撤销结果、发起端、清除的 tool part 数；
  // - `connection_revoke_failed`：断开时厂商撤销失败（不告诉所有者，ADR-0295 §8）；
  // - `connection_grant_changed`：某个 bot 的授予变了（旧级别 → 新级别、确认方式、从哪改的、哪一端）。卡上「批准并不再询问」挂那张审批。
  "connection_created",
  "connection_reauthorized",
  "connection_disconnected",
  "connection_revoke_failed",
  "connection_grant_changed",
  // 所有者自加 MCP（ADR-0293 §3 / §4，SIGLA-2405；所有者级）：改叠加层 / 备注（`detail.via = overlay`，只记改了几个 tool）或 diff 复核后
  // 重新冻结（`via = refreeze`，新增 / 改过 / 移除各几个）。添加记 `connection_created`。
  "mcp_server_reviewed",
  // Skill 库状态变化（ADR-0307 §7.5，所有者级）：启停（`detail = { skillId, enabled }`）。内容变化只在版本表，不重复写审计。
  "skill_state_changed",
  // Skill 硬删（ADR-0307 §7.5，SIGLA-2485，所有者级）：`detail = { skillId, versions, lastContentHash, actor }`，不记 name 与正文。
  "skill_deleted",
  // Skill 级联撤销批次（ADR-0307 §7.4 / §7.5，SIGLA-2491，所有者级）：`detail = { revocationId, root, steps, actor }`——只记 id、版本与来源。
  "skill_revoked",
] as const;
export type AuditStage = (typeof AUDIT_STAGES)[number];

export interface AuditEvent {
  readonly seq: number;
  /** null = 所有者级事件（kill switch / 策略变化 / 云电脑重置 / 云电脑封禁）。 */
  readonly botId: string | null;
  readonly approvalId: string | null;
  readonly stage: AuditStage;
  readonly detail: Readonly<Record<string, unknown>>;
  readonly at: string;
}
