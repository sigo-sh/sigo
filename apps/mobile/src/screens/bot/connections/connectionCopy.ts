// 「连接」三屏共用的文案（SIGLA-2390，ADR-0295 §4 / §10）：级别名与每档一句说明。
import { msg } from "@lingui/core/macro";

import type { GrantLevel, WriteMode } from "@sigla/connectors";

export const GRANT_LEVEL_LABELS = {
  off: msg({ message: "Off", context: "toggle-value" }),
  read: msg`Read`,
  write: msg`Write`,
} as const satisfies Record<GrantLevel, ReturnType<typeof msg>>;

/** HL 的三档说明：Write 只是能提议交易，执行仍归交易策略。 */
export const HL_GRANT_DESCRIPTIONS = {
  off: msg`This bot can’t see your Hyperliquid account or use any trading tools.`,
  read: msg`Can read markets and your account. Can’t propose trades.`,
  write: msg`Can propose trades. Execution follows this bot’s trading policy.`,
} as const satisfies Record<GrantLevel, ReturnType<typeof msg>>;

/** 自有写的确认方式（SIGLA-2395，ADR-0290 §3）：Write 授予上的附加项。 */
export const WRITE_MODE_LABELS = {
  ask: msg({ message: "Ask", context: "own-writes" }),
  auto_own: msg({ message: "Auto", context: "own-writes" }),
} as const satisfies Record<WriteMode, ReturnType<typeof msg>>;

export const WRITE_MODE_DESCRIPTIONS = {
  ask: msg`Confirm each change before it’s made.`,
  auto_own: msg`Make changes in this account without asking.`,
} as const satisfies Record<WriteMode, ReturnType<typeof msg>>;
