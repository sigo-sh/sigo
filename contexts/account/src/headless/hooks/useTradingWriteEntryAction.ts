import type { TradingWriteAction } from "../../domain/trading-write/tradingWriteAction";
import { useTradingWriteAction } from "./useTradingWriteAction";

/**
 * 用户准备进入交易编辑流程时使用的受限动作。
 *
 * 它只裁决 Trading Write Intent，不接收回调，也没有真实写能力。壳在 `run().ran === true` 后
 * 自行打开 Dialog / Sheet / route；因此无法把任意异步命令伪装成已门控写入。
 */
export function useTradingWriteEntryAction(): TradingWriteAction<void, never> {
  return useTradingWriteAction({
    verdict: { canRun: true, run: () => Promise.resolve() },
    isPending: false,
  });
}
