/**
 * 壳级 bootstrap：给 funds 的持久 store（Deposit Flow、Withdrawal Flow、账户内划转 Flow、上次提现目的地址）安装平台 storage
 * 并恢复落盘状态。
 * storage 失败降级为内存态，Promise 仍会完成。
 */
import {
  coreEvmTransferFlowStore,
  type CoreEvmTransferFlowState,
} from "./coreEvmTransferFlowStore";
import { depositFlowStore, type DepositFlowState } from "./depositFlowStore";
import { createFundsJSONStorage, type FundsDeviceStorage } from "./fundsDeviceStorage";
import { withdrawalFlowStore, type PersistedWithdrawalFlowState } from "./withdrawalFlowStore";
import {
  withdrawDestinationMemoryStore,
  type WithdrawDestinationMemoryState,
} from "./withdrawDestinationMemoryStore";

export async function bindFundsDeviceStorage(storage: FundsDeviceStorage): Promise<void> {
  depositFlowStore.persist.setOptions({
    storage: createFundsJSONStorage<DepositFlowState>(storage),
  });
  withdrawalFlowStore.persist.setOptions({
    storage: createFundsJSONStorage<PersistedWithdrawalFlowState>(storage),
  });
  coreEvmTransferFlowStore.persist.setOptions({
    storage: createFundsJSONStorage<CoreEvmTransferFlowState>(storage),
  });
  withdrawDestinationMemoryStore.persist.setOptions({
    storage: createFundsJSONStorage<WithdrawDestinationMemoryState>(storage),
  });
  await Promise.all([
    depositFlowStore.persist.rehydrate(),
    withdrawalFlowStore.persist.rehydrate(),
    coreEvmTransferFlowStore.persist.rehydrate(),
    withdrawDestinationMemoryStore.persist.rehydrate(),
  ]);
}
