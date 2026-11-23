// 详情页「Your position」—— 本人在该市场（question 含全部结果）下的 Outcome 持仓，只读（照稿
// `mobile-outcome-detail`：名字 + 侧 Tag + 盈亏一行，下面 Shares / Avg price / Value / If wins）。
// 数据 = 内核 `useOutcomePositions`（估值 / PnL / ROE 全由内核算好），这里只做格式化；
// 卖出入口仍在交易页底部持仓面板，这里不放第二套提交逻辑。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useOutcomePositions,
  type OutcomeBrowseMarket,
  type OutcomePosition,
} from "@sigla/outcome";
import { formatOutcomeCents, outcomePositionMarketKeyOf } from "@sigla/outcome/shell";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import { signTone } from "../../../platform/format/signedTone";
import { formatOfficialUsd } from "../../../platform/format/usd";
import { Card, Row, SignedText, Tag } from "../../../ui";
import { OUTCOME_DETAIL_DASH } from "./outcomeDetailFormat";

function detailRowsOf(position: OutcomePosition) {
  return {
    shares: position.market?.formatSizeForDisplay(position.size) ?? position.size.toFixed(),
    avg: formatOutcomeCents(position.entryPrice?.toFixed(), 1),
    value:
      position.positionValue === null
        ? OUTCOME_DETAIL_DASH
        : formatOfficialUsd(position.positionValue),
    // 获胜派付 = 份额 × 1 quoteToken，内核读模型 `payoutIfWin` 已算好。
    ifWin: formatOfficialUsd(position.payoutIfWin),
  };
}

function PositionBlock({ position }: { readonly position: OutcomePosition }) {
  const { i18n } = useLingui();
  const rows = detailRowsOf(position);
  const pnl = position.pnlDisplay ?? undefined;
  const outcomeName = position.market?.name ?? position.marketLabel;
  return (
    <View className="gap-2.5">
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          <Text numberOfLines={1} className="min-w-0 shrink text-title font-bold text-foreground">
            {outcomeName}
          </Text>
          <Tag tone={position.side === "no" ? "down" : "up"}>{position.sideLabel ?? "—"}</Tag>
        </View>
        <SignedText
          mono
          tone={pnl === undefined ? "neutral" : signTone(position.pnl)}
          text={pnl === undefined ? OUTCOME_DETAIL_DASH : `${pnl.text} ${pnl.roeText}`}
        />
      </View>
      <View>
        <Row size="sm" label={i18n._(msg`Shares`)} value={rows.shares} />
        <Row size="sm" label={i18n._(msg`Avg price`)} value={rows.avg} />
        <Row size="sm" label={i18n._(msg`Value`)} value={rows.value} />
        <Row
          size="sm"
          label={i18n._(msg({ message: `If ${ph({ outcome: outcomeName })} wins` }))}
          value={rows.ifWin}
        />
      </View>
    </View>
  );
}

export function OutcomeDetailPositions({
  market,
  address,
  demand,
}: {
  readonly market: OutcomeBrowseMarket;
  readonly address: Address | undefined;
  readonly demand: MarketDataDemand;
}) {
  const { positions } = useOutcomePositions(address, demand);
  const marketKey = outcomePositionMarketKeyOf(market);
  const own = positions.filter(
    (position) => position.browseMarket !== null && position.activeGroupKey === marketKey,
  );
  if (address === undefined || own.length === 0) return null;
  return (
    <View>
      <Text className="px-gutter pb-2 pt-[26px] text-title-lg font-extrabold text-foreground">
        <Trans>Your position</Trans>
      </Text>
      <View className="px-gutter">
        <Card pad="md" testID="outcome-detail-positions" className="gap-4">
          {own.map((position, index) => (
            <View
              key={position.coin}
              className={index === 0 ? "" : "border-t border-hair pt-4"}
              testID={`outcome-detail-position-${position.coin}`}
            >
              <PositionBlock position={position} />
            </View>
          ))}
        </Card>
      </View>
    </View>
  );
}
