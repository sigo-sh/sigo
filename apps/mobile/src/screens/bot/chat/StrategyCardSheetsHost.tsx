// 对话里策略卡的两只原生 sheet（SIGLA-2189，ADR-0233）：策略摘要（点回测卡主体）与启动模拟（Paper trade）。由对话屏持有，一屏各一只，
// 卡片经 `useStrategyCardSheets` 呈现；结局在原生关闭完成后由这里导航。
import type { ReactNode } from "react";
import { useRouter } from "expo-router";

import type { BotOwnerSession } from "@sigla/bot";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { useSheetWith } from "../../../ui";
import { BacktestStartSheet, type BacktestStartSubject } from "../../strategies/BacktestStartSheet";
import type { StartExit } from "../../strategies/StartDeploymentSheet";
import {
  StrategySummarySheet,
  type StrategySummaryExit,
  type StrategySummarySubject,
} from "../../strategies/StrategySummarySheet";
import { StrategyCardSheetsContext, type StrategyCardSheets } from "./useStrategyCardSheets";

export function StrategyCardSheetsHost({
  session,
  botId,
  demand,
  children,
}: {
  readonly session: BotOwnerSession;
  readonly botId: string;
  readonly demand: MarketDataDemand;
  readonly children: ReactNode;
}) {
  const router = useRouter();
  const summary = useSheetWith<StrategySummarySubject, StrategySummaryExit>();
  const start = useSheetWith<BacktestStartSubject, StartExit>();
  const openReport = (backtestId: string, scriptName: string) =>
    router.push({ pathname: "/strategy-backtest", params: { id: backtestId, name: scriptName } });
  const sheets: StrategyCardSheets = {
    openReport,
    openSummary: (subject) =>
      void summary.present(subject).then((outcome) => {
        if (outcome.status !== "confirmed") return;
        if (outcome.value.kind === "report")
          openReport(outcome.value.backtestId, subject.scriptName);
        else router.push({ pathname: "/strategy", params: { id: subject.scriptId } });
      }),
    paperTrade: (subject) =>
      void start.present(subject).then((outcome) => {
        // 启动了进部署页；名额满了去策略列表停掉一个
        if (outcome.status !== "confirmed") return;
        if (outcome.value.kind === "started") {
          router.push({
            pathname: "/strategy-deployment",
            params: { id: outcome.value.deploymentId },
          });
        } else {
          router.navigate("/strategies");
        }
      }),
  };
  return (
    <StrategyCardSheetsContext value={sheets}>
      {children}
      <StrategySummarySheet sheet={summary} session={session} botId={botId} demand={demand} />
      <BacktestStartSheet sheet={start} session={session} demand={demand} />
    </StrategyCardSheetsContext>
  );
}
