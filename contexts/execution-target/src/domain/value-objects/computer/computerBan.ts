import { isRecord } from "@sigla/shared-kernel/server";

// 云电脑封禁（SIGLA-2207，ADR-0256 §7 / ADR-0258 §2 §4）：按所有者停用云电脑，运营经 admin 端点写进 `BotComputer` 存储；
// 生效即销毁实例，`computer__*` 回 `computer_unavailable`，聊天不受影响。封禁 / 解封都落所有者级审计（`computer_banned`，
// `bot_id` 为空，记方向与理由码）。
//
// 零运行时依赖：本文件经 `.` 门进两壳、经 `/server` 门进 apps/bot。

/** 封禁理由码（封闭清单，只有运营侧看得到；用户侧文案见 `docs/bot/computer.md` §9.5）。 */
export const COMPUTER_BAN_REASONS = ["mining", "network_abuse", "resource_abuse", "other"] as const;
export type ComputerBanReason = (typeof COMPUTER_BAN_REASONS)[number];

/** 审计方向：封 / 解封。 */
export const COMPUTER_BAN_DIRECTIONS = ["ban", "unban"] as const;
export type ComputerBanDirection = (typeof COMPUTER_BAN_DIRECTIONS)[number];

/** `BotComputer` 存储里的封禁记录（`computer.ban`）：在封 = 有条目，解封即删。 */
export interface ComputerBanRecord {
  readonly reason: ComputerBanReason;
  /** 封禁时刻（ISO）。 */
  readonly at: string;
}

/** 坏形状 → null（调用方按「没封」处理：运营没封过）。 */
export function decodeComputerBanRecord(value: unknown): ComputerBanRecord | null {
  if (!isRecord(value)) return null;
  const reason = COMPUTER_BAN_REASONS.find((known) => known === value["reason"]);
  const at = value["at"];
  if (reason === undefined || typeof at !== "string") return null;
  return { reason, at };
}
