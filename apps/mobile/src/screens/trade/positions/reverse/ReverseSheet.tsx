// 反手 sheet body（mobile-reverse-position）—— 纯 presentational，由 PositionReverseSheet 容器在
// 持仓面板的原生 sheet 内渲染（ADR-0233）。展示当前仓 → 反向后仓的双卡预览 + 风险提示 + 「不再提示」开关 → 一点确认。
//
// 反手 = 单笔 2×size 反向市价、非 reduceOnly（buildReverseVars，两壳同源 @sigla/perps）。本组件不算派生，
// 只读 position/market 做格式化展示；真提交走 perps 反手成品写动作（intent=reverse），回执经
// `useWriteReceiptPresenter`（sheet 面：受理即关、留面时结果行与 verify 提示落在本 sheet，ADR-0204）。
// 「不再提示」勾选写 @sigla/trade-settings.skipReverseConfirm（与 web 同源），勾后入口直接提交不再弹本 sheet。
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { useReverseActions, type PerpMarket, type Position } from "@sigla/perps";
import { formatOrderFeedback } from "@sigla/perps/shell";
import { setSkipReverseConfirm, useSkipReverseConfirm } from "@sigla/trade-settings";

import { currentPerpAssetLogoIdentity } from "../../../../platform/asset-branding/identity";
import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Button, Coin, Icon, Tag, Toggle } from "../../../../ui";
import { useWriteReceiptPresenter } from "../../useWriteReceiptPresenter";
import { WriteResultRow } from "../../WriteResultRow";
import { WriteVerifyNotice } from "../../WriteVerifyNotice";

// 仓位卡：币种 + 方向徽标 + 杠杆/保证金模式 + size。reverse 双卡 size 相同、仅方向翻转。
function PosCard({
  position,
  market,
  isLong,
}: {
  position: Position;
  market: PerpMarket;
  isLong: boolean;
}) {
  const { t } = useLingui();
  return (
    <View className="flex-row items-center gap-[10px] rounded-card bg-fill-2 p-[14px]">
      <Coin sym={market.coin} size={30} identity={currentPerpAssetLogoIdentity(market.coin)} />
      <View className="min-w-0 flex-1 flex-row items-center gap-[6px]">
        <Text numberOfLines={1} className="shrink text-body font-bold text-foreground">
          {market.displayName}
        </Text>
        <Tag tone={isLong ? "up" : "down"}>{isLong ? t`Long` : t`Short`}</Tag>
        <Tag>{`${position.leverage}× ${position.isIsolated ? t`Isolated` : t`Cross`}`}</Tag>
      </View>
      <Text className="text-body font-mono-semibold text-foreground">
        {market.formatSizeFormatted(position.absSize)} {market.coin}
      </Text>
    </View>
  );
}

export function ReverseSheet({
  position,
  market,
  mid,
  onAccepted,
}: {
  position: Position;
  market: PerpMarket;
  /** 反手的市价参考；缺失即不可提交（判定在 `useReverseAction` 内）。 */
  mid: string | undefined;
  /** 关闭本 sheet（受理 / verify 态「关闭」「我已核实」）。 */
  onAccepted: () => void;
}) {
  const colors = useThemeColors();
  const { i18n, t } = useLingui();
  const skip = useSkipReverseConfirm();
  // 回执由内核分类，壳只呈现（ADR-0187）；处置按 account 的 disposition（ADR-0204）。
  const presenter = useWriteReceiptPresenter({ surface: "sheet" });
  const reverseActionFor = useReverseActions();
  // 门 × 裁决 × in-flight 全在成品写动作里（ADR-0108）——与平仓、下单同一处判定。
  const reverseAction = reverseActionFor({
    command: mid === undefined ? null : { position, market, mid },
  });

  return (
    <View>
      <PosCard position={position} market={market} isLong={position.isLong} />

      <View className="items-center py-1.5">
        <Icon name="chevron-down" size={18} color={colors.mutedForeground} />
      </View>

      <PosCard position={position} market={market} isLong={!position.isLong} />

      <Text className="mt-4 text-label font-normal leading-[16px] text-muted-foreground">
        <Trans>
          Reversal can fail if margin is insufficient. Price movement, order-size limits, and
          slippage may make the resulting position differ from the estimate; a complete reversal is
          not guaranteed.
        </Trans>
      </Text>

      <View className="mt-3.5 flex-row items-center justify-between">
        <Text className="font-normal text-body text-foreground">
          <Trans>Don’t show again</Trans>
        </Text>
        <Toggle
          on={skip}
          onChange={setSkipReverseConfirm}
          accessibilityLabel={t`Don’t show again`}
        />
      </View>

      <WriteResultRow notice={presenter.notice} testIDPrefix="reverse-result" className="mt-3.5" />
      {/* verify 提示读该持仓写目标的锁态：关了 sheet 再开照样在（ADR-0204 决策 3）。 */}
      {reverseAction.unresolved.isUnresolved && (
        <WriteVerifyNotice
          testID="reverse-verify"
          className="mt-3.5"
          onClose={onAccepted}
          onVerified={() => {
            reverseAction.unresolved.resolve();
            onAccepted();
          }}
        />
      )}

      <View className="mt-4">
        <Button
          loading={reverseAction.isPending}
          variant="primary"
          size="large"
          full
          disabled={reverseAction.disabled}
          onPress={() => {
            presenter.clear();
            void reverseAction.run().then((outcome) => {
              if (!outcome.ran) {
                presenter.presentBlocked(outcome.reason, reverseAction.unresolved);
                return;
              }
              const message = formatOrderFeedback(outcome.result, i18n);
              if (presenter.present(outcome.result, message) === "close") onAccepted();
            });
          }}
        >
          <Trans>Confirm reverse</Trans>
        </Button>
      </View>
    </View>
  );
}
