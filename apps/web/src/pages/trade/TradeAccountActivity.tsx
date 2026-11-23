/** 交易页底部账户活动：观察并操作当前 master 账户（地址在此注入，共享表本身不读登录态）。 */
import type { JSX } from "react";

import { useMasterAddress } from "@sigla/account";

import { OwnAccountActivityView, type AccountActivityKind } from "@/account";

export function TradeAccountActivity({
  kind,
}: {
  readonly kind: AccountActivityKind;
}): JSX.Element {
  const address = useMasterAddress();
  return <OwnAccountActivityView address={address} kind={kind} host="trade" />;
}
