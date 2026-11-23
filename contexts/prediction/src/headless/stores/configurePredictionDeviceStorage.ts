import { configureDepositBaselineStorage } from "./depositBaseline";
import { configureEventFavoritesStorage } from "./eventFavorites";
import type { PredictionDeviceStorage } from "./predictionDeviceStorage";
import { configureWithdrawalTrackerStorage } from "./withdrawalTracker";

export type { PredictionDeviceStorage } from "./predictionDeviceStorage";

/**
 * 壳级 bootstrap 的单一入口：安装平台 storage，并等待三份 Prediction 设备状态恢复完成。
 * storage 失败由 adapter 降级到内存态，因此该 Promise 仍会确定完成，不会卡住壳启动。
 */
export async function configurePredictionDeviceStorage(
  storage: PredictionDeviceStorage,
): Promise<void> {
  await Promise.all([
    configureEventFavoritesStorage(storage),
    configureDepositBaselineStorage(storage),
    configureWithdrawalTrackerStorage(storage),
  ]);
}
