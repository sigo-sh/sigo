import type { JSX, ReactNode } from "react";

import { OwnAccountContext } from "./ownAccountContext";

/**
 * 包住展示他人账户数据的子树（vault 详情等只读视角）：其内 `useMaskBalances()` 恒为否——
 * Hide Balances 只管「我的钱」（ADR-0137），别人的公开数据不打码。
 */
export function ForeignAccountScope({ children }: { readonly children: ReactNode }): JSX.Element {
  return <OwnAccountContext value={false}>{children}</OwnAccountContext>;
}
