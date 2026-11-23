/**
 * withdrawDestinationMemoryStore — 按账户记住上次用过的提现目的地址（ADR-0160 决策 2）。
 *
 * 内嵌钱包在 Arbitrum route 上目的地址必须由用户填写、无系统默认值；预填「用户自己上次用过的地址」
 * 不违反这一点（那是用户的选择）。按「网络 + master 地址（小写）」分键（与 Withdrawal Flow 同一键），
 * 换账户 / 换网络不串。提现被 HyperCore 接受后由 `useWithdraw` 写入；目的地 = master 的不写（不是用户自填）。
 *
 * 平台 storage 由壳注入（`bindFundsDeviceStorage`），headless 不依赖 browser global。
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { Address, Network } from "@sigla/shared-kernel";

import { createFundsJSONStorage } from "./fundsDeviceStorage";
import { withdrawalFlowKey } from "./withdrawalFlowStore";

export interface WithdrawDestinationMemoryState {
  /** `withdrawalFlowKey(network, master)` → 上次用过的目的地址。 */
  readonly lastDestinations: Readonly<Record<string, Address>>;
}

const INITIAL: WithdrawDestinationMemoryState = { lastDestinations: {} };

export const withdrawDestinationMemoryStore = create<WithdrawDestinationMemoryState>()(
  persist(() => INITIAL, {
    name: "funds-withdraw-destination",
    version: 1,
    storage: createFundsJSONStorage<WithdrawDestinationMemoryState>(),
    skipHydration: true,
  }),
);

// 响应式读须经 `use*` 命名调用：裸 store 调用会被 React Compiler 当普通函数记忆化（与 useCurrentNetwork 同处一 hook 时即漏调 → hook 数不一致）。
const useWithdrawDestinationMemoryStore = withdrawDestinationMemoryStore;

export function rememberWithdrawDestination(
  network: Network,
  master: string,
  destination: Address,
): void {
  const key = withdrawalFlowKey(network, master);
  withdrawDestinationMemoryStore.setState((state) => ({
    lastDestinations: { ...state.lastDestinations, [key]: destination },
  }));
}

/** 当前账户上次用过的提现目的地址（响应式）；没用过或 master 未就绪为 `null`。 */
export function useLastWithdrawDestination(master: Address | null | undefined): Address | null {
  const network = useCurrentNetwork();
  const key = master ? withdrawalFlowKey(network, master) : null;
  return useWithdrawDestinationMemoryStore((state) =>
    key === null ? null : (state.lastDestinations[key] ?? null),
  );
}
