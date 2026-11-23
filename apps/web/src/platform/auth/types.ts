/**
 * web 壳 auth 层类型（ADR-0055）。编排/状态全在 @sigla/account 的 AuthSession；本层只发布「输入适配 + 快照 + 命令」。
 */
import type { AccountContextValue } from "@sigla/account";

/** auth context 发布面：SessionState 单一状态词汇 + 钱包句柄 + 命令（去 React Query，ADR-0055）。 */
/** web 壳沿用的命名；契约本体由 account Published Language 定义。 */
export type HyperliquidAuthValue = AccountContextValue;
