import {
  COMPUTER_FEATURE_KEY,
  entitlementLapsed,
  type EntitlementSnapshot,
} from "@sigla/agent-tooling";

/**
 * 所有者此刻能不能用云电脑（ADR-0257 §5）：权益 flag `bot.computer` = 1。没有快照、快照已过期（付费到期、还没有新会话带来新快照）、
 * 快照里没有这一项（billing 还没下发，server 先于 bot 发版前）→ 不可用（fail-closed）。
 */
export function computerEntitled(snapshot: EntitlementSnapshot | null, now: Date): boolean {
  if (snapshot === null || entitlementLapsed(snapshot, now)) return false;
  return snapshot.features[COMPUTER_FEATURE_KEY] === 1;
}
