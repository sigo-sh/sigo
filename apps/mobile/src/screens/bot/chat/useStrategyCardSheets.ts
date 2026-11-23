// 对话里策略卡的 sheet 句柄（SIGLA-2189）：宿主 `StrategyCardSheetsHost` 写入，卡片读；没有宿主（模板示例）读到 null，不给操作。
import { createContext, use } from "react";

import type { BacktestStartSubject } from "../../strategies/BacktestStartSheet";
import type { StrategySummarySubject } from "../../strategies/StrategySummarySheet";

export interface StrategyCardSheets {
  /** 打开策略摘要弹层。 */
  readonly openSummary: (subject: StrategySummarySubject) => void;
  /** 照这次回测拉起启动模拟。 */
  readonly paperTrade: (subject: BacktestStartSubject) => void;
  /** 进这次回测的报告。 */
  readonly openReport: (backtestId: string, scriptName: string) => void;
}

export const StrategyCardSheetsContext = createContext<StrategyCardSheets | null>(null);

export function useStrategyCardSheets(): StrategyCardSheets | null {
  return use(StrategyCardSheetsContext);
}
