// 对话里回测卡的「Paper trade」（SIGLA-2189，稿 `mobile-bot-chat` thread = strategy → `mobile-deployment-sheet-start`）：拉起策略页
// 同一个启动模拟表单，照这次回测的版本与运行配置开。由对话屏的策略卡宿主持有（ADR-0233）；body 挂上才拉策略详情与这次回测，到了
// 才出表单，结局（启动了 / 名额满了）交回宿主在原生关闭完成后导航。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { MarketDataDemand } from "@sigla/shared-kernel";
import { useBacktest, useStrategy, type StrategyOwnerSession } from "@sigla/strategy";

import { LoadingPanel, Sheet, SheetHeader, StatePanel, type SubjectSheet } from "../../ui";
import { StartForm, type StartExit } from "./StartDeploymentSheet";

export interface BacktestStartSubject {
  readonly scriptId: string;
  readonly scriptName: string;
  readonly backtestId: string;
}

export function BacktestStartSheet({
  sheet,
  session,
  demand,
}: {
  readonly sheet: SubjectSheet<BacktestStartSubject, StartExit>;
  readonly session: StrategyOwnerSession;
  readonly demand: MarketDataDemand;
}) {
  return (
    <Sheet controller={sheet.controller} size="large" testID="backtest-start-native-sheet">
      {sheet.subject !== null && (
        <BacktestStartBody
          subject={sheet.subject}
          session={session}
          demand={demand}
          onExit={(exit) => sheet.controller.confirm(exit)}
        />
      )}
    </Sheet>
  );
}

function BacktestStartBody({
  subject,
  session,
  demand,
  onExit,
}: {
  readonly subject: BacktestStartSubject;
  readonly session: StrategyOwnerSession;
  readonly demand: MarketDataDemand;
  readonly onExit: (exit: StartExit) => void;
}) {
  const { t } = useLingui();
  const strategy = useStrategy(session, subject.scriptId, demand);
  const record = useBacktest(session, subject.backtestId, demand);
  const version =
    record.data === undefined
      ? undefined
      : strategy.data?.versions.find((item) => item.id === record.data.versionId);
  if (record.data !== undefined && version !== undefined) {
    return (
      <StartForm
        subject={{
          scriptName: subject.scriptName,
          version,
          latest: strategy.data?.versions.at(-1)?.id === version.id,
          runConfig: { id: record.data.runConfigId, config: record.data.config },
        }}
        session={session}
        demand={demand}
        onExit={onExit}
      />
    );
  }
  // 两样都到了却对不上版本（版本被删）按读失败处理
  const failed =
    strategy.isError ||
    record.isError ||
    (strategy.data !== undefined && record.data !== undefined);
  return (
    <View className="flex-1">
      <SheetHeader title={t`Start paper trading`} />
      {failed ? (
        <StatePanel
          testID="backtest-start-error"
          tone="short"
          message={t`Couldn’t load this strategy. Check your connection and try again.`}
          onRetry={() => {
            void strategy.refetch();
            void record.refetch();
          }}
        />
      ) : (
        <LoadingPanel />
      )}
    </View>
  );
}
