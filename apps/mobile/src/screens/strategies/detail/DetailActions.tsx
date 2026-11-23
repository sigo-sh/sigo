// 策略详情页的底栏与右上角 ⋯（从 StrategyDetailScreen 拆出，2026-11-23）：底栏一主一次按生命周期定，⋯ 放底栏没放的那个部署动作与
// View code。主按钮的判定在详情屏（还没回测过 / 实盘在跑 / 模拟在跑且实盘开放 / 其余）。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { ActionMenu, BottomActionBar, Button, Icon, type ActionMenuAction } from "../../../ui";

/** 底栏的主按钮（按生命周期定，见上）。 */
export type DetailPrimary = "run-backtest" | "view-live" | "go-live" | "paper-trade";

/** 底栏一主一次：主 = 屏按生命周期定的那个动作；次 = Run backtest（主按钮就是它时，次按钮是置灰的 Paper trade）。 */
export function DetailActionBar({
  primary,
  hasVersion,
  hasRunConfig,
  onRunBacktest,
  onPaperTrade,
  onGoLive,
  onViewLive,
}: {
  readonly primary: DetailPrimary;
  readonly hasVersion: boolean;
  readonly hasRunConfig: boolean;
  readonly onRunBacktest: () => void;
  readonly onPaperTrade: () => void;
  readonly onGoLive: () => void;
  readonly onViewLive: () => void;
}) {
  const { t } = useLingui();
  if (primary === "run-backtest") {
    return (
      <BottomActionBar testID="strategy-actions">
        <Button
          variant="secondary"
          size="large"
          full
          disabled
          onPress={onPaperTrade}
          testID="strategy-paper-trade"
        >
          {t`Paper trade`}
        </Button>
        <Button
          variant="primary"
          size="large"
          full
          disabled={!hasVersion}
          onPress={onRunBacktest}
          testID="strategy-run-backtest"
        >
          {t`Run backtest`}
        </Button>
      </BottomActionBar>
    );
  }
  return (
    <BottomActionBar testID="strategy-actions">
      <Button
        variant="secondary"
        size="large"
        full
        disabled={!hasVersion}
        onPress={onRunBacktest}
        testID="strategy-run-backtest"
      >
        {t`Run backtest`}
      </Button>
      {primary === "view-live" ? (
        <Button
          variant="primary"
          size="large"
          full
          onPress={onViewLive}
          testID="strategy-view-live"
        >
          {t`View live deployment`}
        </Button>
      ) : primary === "go-live" ? (
        <Button
          variant="primary"
          size="large"
          full
          disabled={!hasVersion || !hasRunConfig}
          onPress={onGoLive}
          testID="strategy-go-live"
        >
          {t`Go live`}
        </Button>
      ) : (
        <Button
          variant="primary"
          size="large"
          full
          disabled={!hasVersion}
          onPress={onPaperTrade}
          testID="strategy-paper-trade"
        >
          {t`Paper trade`}
        </Button>
      )}
    </BottomActionBar>
  );
}

export type MoreAction = "paper-trade" | "go-live" | "view-code" | "rename" | "delete";

/** 右上角「更多」：底栏没放的那个部署动作 + View code（普通用户不读代码，代码只从这里进）。 */
export function StrategyMoreMenu({
  actions,
  onAction,
}: {
  readonly actions: ReadonlyArray<ActionMenuAction<MoreAction>>;
  readonly onAction: (key: MoreAction) => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  return (
    <ActionMenu
      title={t`More`}
      testID="strategy-more"
      accessibilityLabel={t`More`}
      actions={actions}
      onAction={onAction}
    >
      <View className="h-9 w-9 items-center justify-center">
        <Icon name="ellipsis-horizontal" size={20} color={colors.foreground} />
      </View>
    </ActionMenu>
  );
}
