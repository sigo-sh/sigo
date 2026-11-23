// 账户门的公开确认契约（ADR-0233，SIGLA-1909）：登录（首次使用）与交易授权（Enable Trading）
// 两张 sheet 由壳级写意图门 `TradingWriteIntentProvider` 持有，任何功能经 `useAccountGate()` 请求，`await` 得结果：
//   · confirmed `{ kind: "completed" }`：门已打开（有了账户 / 交易已开启）；
//   · confirmed `{ kind: "navigate" }`：用户选了去某页继续（建 / 导入钱包、切换账户），门宿主在 sheet 关闭完成后导航；
//   · cancelled / failed / declined：没打开门（关掉、呈现失败、同一张门 sheet 已在场）。
// 结果恰好结算一次、在原生关闭完成后才到——调用方可以在结果里直接接下一步，不用猜 sheet 何时离场。
// 交易写意图本身仍走 `@sigla/account` 的成品写动作（guard 拦下即开对应门，不保存原动作，ADR-0108）。
import { createContext, use } from "react";
import type { Href } from "expo-router";

import type { SheetOutcome } from "../../ui";

export type AccountGateExit =
  { readonly kind: "completed" } | { readonly kind: "navigate"; readonly href: Href };

export type AccountGateOutcome = SheetOutcome<AccountGateExit>;

/** 门 sheet body 的出口（壳注入的登录 / 说明窗组件收这一形状）。 */
export interface AccountGateSheetProps {
  /** 门已打开或用户选了去某页继续：关闭本 sheet，关闭完成后结算（navigate 由门宿主导航）。 */
  readonly onExit: (exit: AccountGateExit) => void;
  /** 只是关掉（Not now / Got it）：按取消结算。 */
  readonly onClose: () => void;
}

export interface AccountGate {
  /** 打开登录（首次使用）sheet。 */
  readonly requestLogin: () => Promise<AccountGateOutcome>;
  /** 打开交易授权说明窗（Enable Trading 连签）。 */
  readonly requestTradingAccess: () => Promise<AccountGateOutcome>;
}

export const AccountGateContext = createContext<AccountGate | null>(null);

export function useAccountGate(): AccountGate {
  const gate = use(AccountGateContext);
  if (gate === null)
    throw new Error("useAccountGate must be used inside TradingWriteIntentProvider");
  return gate;
}
