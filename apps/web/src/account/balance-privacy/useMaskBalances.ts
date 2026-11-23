/**
 * web 壳的 Hide Balances 打码入口（ADR-0137 / SIGLA-1036）：金额投影一律经 `useMaskBalances()`
 * 取开关、经 `@sigla/trade-settings` 的 `maskBalance` 出字形，不各自读偏好、不各写掩码字面量。
 *
 * 隐私开关只管「我的钱」：vault / 第三方地址的只读视角由宿主包 `<ForeignAccountScope>`，
 * 其内一律不打码。缺省（无 scope）= 当前账户自己的数据。覆盖清单见 `balancePrivacyCoverage.test.ts`。
 */
import { useContext } from "react";

import { useHideBalances } from "@sigla/trade-settings";

import { OwnAccountContext } from "./ownAccountContext";

/** 当前位置的金额是否该打码 = 隐私开关开 且 展示的是当前账户自己的数据。 */
export function useMaskBalances(): boolean {
  const hideBalances = useHideBalances();
  const ownAccount = useContext(OwnAccountContext);
  return hideBalances && ownAccount;
}
