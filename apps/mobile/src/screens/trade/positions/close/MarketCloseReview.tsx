// 市价平仓的只读 review（SIGLA-527）—— 纯 presentational，由 CloseSheet 在 **Market 模式点最终 CTA
// 之后**就地渲染（替换 composer 的可编辑区，不新开 sheet）。
//
// 为什么就地渲染而不是叠一张子 sheet：review 是同一笔平仓的第二步（不是选择器），就地换区让「确认」与
// 「返回」都留在一张 sheet 里；composer 的 state 全住在 CloseSheet 上，Back 回去逐字还原。
//
// 只读：本组件不持有任何数量 / 价格输入，也不改写命令——`plan` 就是 composer 那一份，提交的也是它。
// 数值全部来自共享平仓票的回显字段（`PositionCloseFields`）与市场实体的格式化，壳不重算金融派生。
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { PerpMarket, PositionCloseFields } from "@sigla/perps";

import { formatSignedUsd, pnlTone } from "../../../../platform/format/usd";
import { Button, Row } from "../../../../ui";
import { DontShowAgainRow } from "../../DontShowAgainRow";
import { useOrderTypeLabels } from "../../orderTypeLabels";

export function MarketCloseReview({
  market,
  plan,
  confirmLabel,
  isSubmitting,
  isConfirmDisabled,
  isDontShowAgain,
  onDontShowAgainChange,
  onConfirm,
  onBack,
}: {
  readonly market: PerpMarket;
  /** composer 已 compose 的那一份计划（数量 / 预计盈亏），本页只读不改。 */
  readonly plan: Pick<PositionCloseFields, "lotSize" | "estPnl">;
  /** 与 composer CTA 逐字同一份标签（含「· N%」部分平仓后缀），由父注入以免两处各写一遍。 */
  readonly confirmLabel: ReactNode;
  readonly isSubmitting: boolean;
  readonly isConfirmDisabled: boolean;
  /** 勾上＝写 `skipMarketCloseConfirm`（下一次起跳过本页），当前这次仍停在本页由用户自己确认。 */
  readonly isDontShowAgain: boolean;
  readonly onDontShowAgainChange: (next: boolean) => void;
  readonly onConfirm: () => void;
  readonly onBack: () => void;
}) {
  const { t } = useLingui();
  const orderTypeLabels = useOrderTypeLabels();

  return (
    <View testID="market-close-review">
      <Text className="mb-3 text-label leading-[19px] text-text-3">
        <Trans>This will attempt to immediately close the position.</Trans>
      </Text>

      <View className="mb-1 rounded-card bg-fill-2 px-3.5">
        <Row
          testID="market-close-review-size"
          label={t`Close size`}
          value={`${market.formatSizeFormatted(plan.lotSize)} ${market.coin}`}
        />
        {/* 市价平仓没有委托价可确认——保护价是 mid×(1−8%) 的固定带宽，不是用户选的价 */}
        <Row testID="market-close-review-price" label={t`Price`} value={orderTypeLabels.market} />
        {/* 标记价不在本框里再印一遍：composer 的 Entry / Mark 两行在 review 期是**留在场上**的
            （它们本就只读），重复一行只会让人以为是两个不同的数。 */}
        <Row
          testID="market-close-review-pnl"
          label={t`Estimated PnL`}
          value={plan.estPnl !== null ? formatSignedUsd(plan.estPnl) : "—"}
          tone={plan.estPnl !== null ? pnlTone(plan.estPnl) : "neutral"}
          sub="USDC"
        />
        {/* 平仓恒 reduceOnly（`buildMarketCloseVars`），不是本页能改的选项，只是把事实说清楚 */}
        <Row testID="market-close-review-reduce-only" label={t`Reduce only`} value={t`Yes`} />
      </View>

      <DontShowAgainRow
        isChecked={isDontShowAgain}
        onChange={onDontShowAgainChange}
        testID="market-close-dont-show-again-toggle"
      />

      <View className="mt-4 gap-2">
        <Button
          loading={isSubmitting}
          testID="market-close-review-confirm"
          variant="primary"
          size="large"
          full
          disabled={isConfirmDisabled}
          onPress={onConfirm}
        >
          {confirmLabel}
        </Button>
        {/* 返回 composer：本页只是插在 CTA 与提交之间的一层，数量 / 模式原样留在 composer 上 */}
        <Button
          testID="market-close-review-back"
          variant="ghost"
          size="large"
          full
          disabled={isSubmitting}
          onPress={onBack}
        >
          <Trans>Back</Trans>
        </Button>
      </View>
    </View>
  );
}
