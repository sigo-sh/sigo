/**
 * Earn 写后权威回读挡板（ADR-0311 §6，SIG-20 review 第 5 条）：某账户一笔 borrowLend 已受理、但写后回读
 * 失败 ⇒ 该账户的 lending 余额 / 额度可能是旧的，四个动作（Supply / Withdraw / Borrow / Repay）都不得在
 * 旧 max 上再发下一笔，直到某次权威回读成功。
 *
 * 挡板按账户存在 context 级 store 里，而不是动作 hook 的实例 state：Earn 弹窗 / sheet 每次打开是一个新
 * 会话，受理即关窗——挡板若随会话卸载，重开就能按陈旧 max 提交。四动作共享一份：回读的是同一份账户
 * 状态，一笔 Supply 改的也是 Withdraw 的 max。
 */
import { create } from "zustand";

import { normalizeAddress, type Address } from "@sigla/shared-kernel";

interface LendingRefreshGatesStore {
  /** 回读失败、挡住提交的账户（键 = 归一化地址）。 */
  readonly staleAccounts: Readonly<Record<string, true>>;
  readonly markStale: (account: Address) => void;
  readonly markFresh: (account: Address) => void;
}

export const useLendingRefreshGates = create<LendingRefreshGatesStore>()((set) => ({
  staleAccounts: {},
  markStale: (account) => {
    set((state) => ({
      staleAccounts: { ...state.staleAccounts, [normalizeAddress(account)]: true },
    }));
  },
  markFresh: (account) => {
    set((state) => {
      const key = normalizeAddress(account);
      if (state.staleAccounts[key] === undefined) return state;
      const { [key]: _fresh, ...rest } = state.staleAccounts;
      return { staleAccounts: rest };
    });
  },
}));

/** 该账户是否被「写后回读失败」挡住。 */
export function useLendingRefreshBlocked(account: Address | undefined): boolean {
  return useLendingRefreshGates((state) =>
    account === undefined ? false : state.staleAccounts[normalizeAddress(account)] === true,
  );
}
