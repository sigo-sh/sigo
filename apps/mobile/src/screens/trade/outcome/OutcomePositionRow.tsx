// 一条 Outcome 持仓行：详情页「Your position」与交易页底部 Positions 面板共用的展示件。
// 数据 = 内核 `OutcomePosition`（估值 / PnL / ROE 全由内核算好），这里只做格式化；
// 未知数值（mark 未到 / 无入场成本）一律渲 `—`，不当零。
import { Pressable, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { OutcomePosition } from "@sigla/outcome";
import { formatOutcomeCents } from "@sigla/outcome/shell";
import { formatOfficialQuote } from "@sigla/shared-kernel";

import { signTone } from "../../../platform/format/signedTone";
import { Button, SignedText, Stat, Tag } from "../../../ui";
import { OUTCOME_DETAIL_DASH } from "./outcomeDetailFormat";

export function OutcomePositionRow({
  position,
  showSlot,
  showTitle = false,
  onOpen,
  onSell,
}: {
  readonly position: OutcomePosition;
  /** 多结果市场才需要在侧 tag 旁标出所属结果名。 */
  readonly showSlot: boolean;
  /** 行头先放一行市场名（跨市场列表用；详情页本身已在该市场内，不重复）。 */
  readonly showTitle?: boolean;
  /** 点行打开对应市场；缺省（无导航 metadata）则整行不可点。 */
  readonly onOpen?: (() => void) | undefined;
  /** 卖出入口；缺省（无可卖目标）则不渲按钮。 */
  readonly onSell?: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const pnl = position.pnlDisplay ?? undefined;
  const body = (
    <View className="gap-2.5">
      {showTitle && (
        <Text
          numberOfLines={2}
          className="text-body font-bold text-foreground"
          testID={`outcome-position-title-${position.coin}`}
        >
          {position.marketLabel}
        </Text>
      )}
      <View className="flex-row items-center gap-2">
        <Tag tone={position.side === "no" ? "down" : "up"}>{position.sideLabel ?? "—"}</Tag>
        {showSlot && (
          <Text
            numberOfLines={1}
            className="min-w-0 shrink text-body font-semibold text-muted-foreground"
          >
            {position.market?.name ?? position.marketLabel}
          </Text>
        )}
        {/* 内核 `className` 是 web 壳 Tailwind，本壳只取文本、色按 pnl 符号走 toneClass 单门。 */}
        <SignedText
          mono
          tone={pnl === undefined ? "neutral" : signTone(position.pnl)}
          text={pnl === undefined ? OUTCOME_DETAIL_DASH : `${pnl.text} ${pnl.roeText}`}
          className="ml-auto"
        />
      </View>
      <View className="flex-row gap-2">
        <Stat
          className="min-w-0 flex-1"
          mono
          label={t`Shares`}
          value={position.market?.formatSizeForDisplay(position.size) ?? position.size.toFixed()}
        />
        <Stat
          className="min-w-0 flex-1"
          mono
          label={t`Avg`}
          value={formatOutcomeCents(position.entryPrice?.toFixed(), 1)}
        />
        <Stat
          className="min-w-0 flex-1"
          mono
          label={t({ message: "Current", context: "price-label" })}
          value={formatOutcomeCents(position.markPrice?.toFixed(), 1)}
        />
        <Stat
          className="min-w-0 flex-1"
          mono
          label={t`Value`}
          value={
            position.positionValue === null
              ? OUTCOME_DETAIL_DASH
              : `$${formatOfficialQuote(position.positionValue)}`
          }
        />
      </View>
    </View>
  );
  return (
    <View testID={`outcome-detail-position-${position.coin}`} className="gap-2.5">
      {onOpen === undefined ? (
        body
      ) : (
        <Pressable
          accessibilityRole="button"
          onPress={onOpen}
          testID={`outcome-position-open-${position.coin}`}
          className="active:opacity-60"
        >
          {body}
        </Pressable>
      )}
      {onSell !== undefined && (
        <Button
          variant="secondary"
          size="regular"
          full
          onPress={onSell}
          testID={`outcome-position-sell-${position.coin}`}
        >
          <Trans>Sell</Trans>
        </Button>
      )}
    </View>
  );
}
