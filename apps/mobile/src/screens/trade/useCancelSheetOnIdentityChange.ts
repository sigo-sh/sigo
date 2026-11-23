import { useEffect } from "react";

import type { SheetController } from "../../ui";

/**
 * 交易身份变了 ⇒ 取消这只自持 sheet 的在场请求：旧市场 / 旧结果上开的选择、设置或兑换不跟着换到新上下文，
 * 用户在新上下文里重新打开。cleanup 同时覆盖卸载（Sheet 卸载本身也按取消结算）。
 *
 * `identity` 由所在面给：永续 / 现货 = 票据身份（账户 × 市场）；Outcome 下单卡 = 结果 + 侧的 slug（账户切换由
 * `dismissAllSheets` 整栈收起）；Convert 抽屉 = slug × 地址（它的金额与反馈绑登录地址）。
 */
export function useCancelSheetOnIdentityChange<T>(sheet: SheetController<T>, identity: string) {
  const { cancel } = sheet;
  useEffect(() => cancel, [cancel, identity]);
}
