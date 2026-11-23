import type { Address } from "@sigla/shared-kernel";

import { derivePolymarketWallets } from "../domain/calculators/account/predictionAccounts";
import {
  withdrawalTrackerStore,
  type WithdrawalRecord,
} from "../headless/stores/withdrawalTracker";

/**
 * tracker 按**账户地址**分槽（单槽）。壳里用的是 owner 的 active 账户（已部署 ⇒ `deposit-wallet-uups`），
 * 测试只认 owner，故这里把 owner 换算成那个槽位——前提是 `createTestPredictionRuntime` 摆的链上只读里该账户已部署。
 */
const slotOf = (owner: Address): string =>
  derivePolymarketWallets(owner).find((wallet) => wallet.kind === "deposit-wallet-uups")?.address ??
  owner;

/** 往提现 tracker 摆一笔 owner 的在途记录；返回清除函数（`afterEach` 里调，免得单槽记录漏进下一条用例）。 */
export function seedWithdrawalRecord(owner: Address, record: WithdrawalRecord): () => void {
  withdrawalTrackerStore.getState().start(slotOf(owner), record);
  return () => withdrawalTrackerStore.getState().clear(slotOf(owner));
}

/** 读 owner 当前的提现记录（断言「关窗即清 / 在途不清」用）。 */
export function readWithdrawalRecord(owner: Address): WithdrawalRecord | undefined {
  return withdrawalTrackerStore.getState().records[slotOf(owner).toLowerCase()];
}
