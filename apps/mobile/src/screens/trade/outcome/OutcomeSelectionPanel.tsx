// Outcome 交易面右列（本票只读）—— 稿 trade-outcome.jsx 右列的「结果选择 + Yes/No 侧」两块，其下摆行情摘要。
// 切结果 / 侧 = 换 active slug（`selectTradeTarget`，slug 本身带 binary side），不另存一份侧状态；
// 下单表单票（后续）以 active 侧为路由侧初始化票据，与 web 同口径。不展示可提交的占位表单。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useOutcomeHeaderStats, type ActiveOutcomeMarket } from "@sigla/outcome";
import { outcomeSideTradeTargets } from "@sigla/outcome/shell";
import {
  formatOfficialQuote,
  formatPercent,
  unitPriceToCents,
  withThousands,
} from "@sigla/shared-kernel";

import { compactUsd } from "../../../platform/format/compactUsd";
import { useTradeTargetSelection } from "../../../platform/market-picker/tradeTarget";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { capsuleShape, ChoiceSheet, DropButton, Row, Sheet, useSheet } from "../../../ui";
import { useCancelSheetOnIdentityChange } from "../useCancelSheetOnIdentityChange";

const SIDE_SHAPE = capsuleShape(32);

/**
 * 稿 `OcSideSeg`：选中填结果色（binary side 0 = Yes / 1 = No，具名两侧同理），未选中中性。
 * 结果色不随涨跌配色偏好翻转（ADR-0139 决策 10，SIGLA-2170），不吃 long/short fill。
 */
const SIDE_ACTIVE_CLASS = { yes: "bg-outcome-yes-fill", no: "bg-outcome-no-fill" } as const;

function centsText(chance: Parameters<typeof unitPriceToCents>[0] | undefined): string {
  const cents = chance === undefined ? undefined : unitPriceToCents(chance);
  return cents === undefined ? "—" : `${withThousands(formatPercent(cents, 0))}¢`;
}

export function OutcomeSelectionPanel({ market }: { readonly market: ActiveOutcomeMarket }) {
  const tradeTarget = useTradeTargetSelection();
  const { t } = useLingui();
  const targets = outcomeSideTradeTargets(market.browseMarket);
  const outcomeId = market.slot.outcomeId;
  const sides = targets.filter((target) => target.slot.outcomeId === outcomeId);
  // 结果列表：每个 slot 取与当前同侧的那条 slug，切结果时保留 Yes/No 侧。
  const slotChoices = targets.filter((target) => target.side.side === market.side);

  const { ticker, openInterest } = useOutcomeHeaderStats(
    market.coin,
    market.outcomeMarket.coinFor(market.side === "yes" ? "no" : "yes"),
    useScreenDemand(),
  );

  // 结果选择 sheet 归本面（ADR-0233）：选中即关，切结果在原生关闭完成后执行（同选币 sheet），
  // 取消（下拉 / 遮罩 / ✕）不改当前结果；结果 / 侧一变即收起。
  const slotSheet = useSheet<string>();
  useCancelSheetOnIdentityChange(slotSheet, market.slug);
  const openOutcomePicker = async (): Promise<void> => {
    const outcome = await slotSheet.present();
    if (outcome.status !== "confirmed" || outcome.value === market.slug) return;
    tradeTarget.select({ kind: "outcome", locator: outcome.value });
  };

  return (
    <View testID="outcome-selection-panel" className="min-w-0 flex-1 gap-3">
      {market.browseMarket.slots.length > 1 ? (
        <DropButton
          grow
          label={market.slot.name}
          testID="outcome-slot-trigger"
          accessibilityLabel={`${t({ message: "Outcome", context: "outcome-option" })}, ${market.slot.name}`}
          onPress={() => void openOutcomePicker()}
        />
      ) : null}
      <Sheet controller={slotSheet} testID="outcome-slot-choice-native-sheet">
        <ChoiceSheet
          title={t({ message: "Outcome", context: "outcome-option" })}
          testID="outcome-slot-choice"
          value={market.slug}
          options={slotChoices.map((target) => ({ value: target.slug, label: target.slot.name }))}
          onSelect={slotSheet.confirm}
        />
      </Sheet>
      <View className="flex-row gap-1 rounded-full bg-card p-1" accessibilityRole="radiogroup">
        {sides.map((target) => {
          const on = target.side.side === market.side;
          return (
            <Pressable
              key={target.slug}
              testID={`outcome-side-${target.side.side}`}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${target.side.label} ${centsText(target.chance)}`}
              onPress={() => tradeTarget.select({ kind: "outcome", locator: target.slug })}
              style={SIDE_SHAPE}
              className={`min-w-0 flex-1 flex-row items-center justify-center gap-1 px-1 ${on ? SIDE_ACTIVE_CLASS[target.side.side] : ""}`}
            >
              <Text
                numberOfLines={1}
                className={`shrink text-body font-bold ${on ? "text-on-fill" : "text-muted-foreground"}`}
              >
                {target.side.label}
              </Text>
              <Text className={`font-mono text-caption ${on ? "text-on-fill" : "text-text-3"}`}>
                {centsText(target.chance)}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View>
        <Row
          size="xs"
          label={t`24h Vol`}
          testID="outcome-volume"
          value={
            ticker?.quoteVolume == null
              ? "—"
              : `${formatOfficialQuote(ticker.quoteVolume)} ${market.slot.quoteToken}`
          }
        />
        <Row
          size="xs"
          label={t`Open interest`}
          testID="outcome-open-interest"
          value={openInterest === null ? "—" : compactUsd(openInterest)}
        />
      </View>
    </View>
  );
}
