import { nextCandleClose } from "../../domain/calculators/candleClock";
import type { BacktestRecord } from "../../domain/entities/strategy";
import type { DeploymentRun, StrategyDetail } from "./performance";

// 对话里点策略卡看到的摘要（SIGLA-2189，稿 `web-bot-chat` 的 drawer / `mobile-bot-chat-sheet-strategy`）：谁建的、是不是这段
// 对话、几个版本、在跑的部署各自到哪一步、最新回测是哪个版本。两壳共用，壳只拼文案与格式化。

export interface StrategySummaryRun {
  readonly run: DeploymentRun;
  /** 部署在跑的版本号；版本找不到为 null。 */
  readonly versionNumber: number | null;
  /** 启动后还没收过一根 K 线：从下一根收盘起才交易。 */
  readonly awaitingFirstClose: boolean;
}

export interface StrategySummary {
  /** 建它的 Bot，以及是不是当前这个 Bot 在对话里建的（Routine 建的没有对话）；没有 Bot 出处为 null。 */
  readonly createdBy: { readonly botId: string; readonly inThisConversation: boolean } | null;
  readonly versionCount: number;
  /** 在跑的部署（运行中 + 暂停中），顺序同详情（新启动的在前）。 */
  readonly activeRuns: readonly StrategySummaryRun[];
  readonly pausedCount: number;
  /** 最新一次回测用的版本号；没有回测或版本找不到为 null。 */
  readonly latestBacktestVersion: number | null;
}

export function strategySummary(
  detail: Pick<StrategyDetail, "bot" | "versions" | "deploymentRuns">,
  latestBacktest: Pick<BacktestRecord, "versionId"> | null,
  context: { readonly botId: string; readonly now: number },
): StrategySummary {
  const { bot, versions, deploymentRuns } = detail;
  const versionNumber = (versionId: string) =>
    versions.find((version) => version.id === versionId)?.number ?? null;
  const active = deploymentRuns.filter((run) => run.deployment.status !== "stopped");
  return {
    createdBy:
      bot === null
        ? null
        : {
            botId: bot.botId,
            inThisConversation: bot.botId === context.botId && bot.threadId !== null,
          },
    versionCount: versions.length,
    activeRuns: active.map((run) => ({
      run,
      versionNumber: versionNumber(run.deployment.versionId),
      awaitingFirstClose:
        nextCandleClose(run.deployment.config.interval, run.deployment.startedAt) > context.now,
    })),
    pausedCount: active.filter((run) => run.deployment.status === "paused").length,
    latestBacktestVersion: latestBacktest === null ? null : versionNumber(latestBacktest.versionId),
  };
}
