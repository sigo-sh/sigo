// 详情页「About」（SIGLA-2167，照稿 `mobile-outcome-detail`）：结算说明摘要 + 结算时刻 / Deployer +
// Full rules 入口。判官口径同 `OutcomeDetailRulesSheet`：规则文案来自内核 ACL 归一化的 `settlementDetails`，
// 事实不足就如实说明；没有结算时刻依据不猜时间。
//
// 稿里另有一行 Resolution source，但数据层没有这个字段（`OutcomeSettlementDetails` 只给 title /
// summary / rules / conclusion）——不编造来源，直接不渲该行。
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { OutcomeBrowseMarket } from "@sigla/outcome";

import { Button, Row } from "../../../ui";
import { formatOutcomeEndTime } from "./outcomeDetailFormat";

export function OutcomeDetailAbout({
  market,
  onOpenRules,
}: {
  readonly market: OutcomeBrowseMarket;
  readonly onOpenRules: () => void;
}) {
  const { i18n } = useLingui();
  const details = market.settlementDetails;
  const endTime = formatOutcomeEndTime(market.settlesAt, i18n.locale);
  return (
    <View testID="outcome-detail-about">
      <Text className="px-gutter pb-2 pt-[26px] text-title-lg font-extrabold text-foreground">
        <Trans>About</Trans>
      </Text>
      {details.kind === "available" ? (
        <Text className="px-gutter text-body leading-5 text-muted-foreground">
          {details.summary}
        </Text>
      ) : (
        <Text
          testID="outcome-detail-rules-unavailable"
          className="px-gutter text-body leading-5 text-muted-foreground"
        >
          <Trans>Settlement details are unavailable for this market.</Trans>
        </Text>
      )}
      {endTime === undefined && market.venue === undefined ? null : (
        <View className="px-gutter pt-3.5">
          {endTime === undefined ? null : (
            <Row size="sm" mono={false} label={<Trans>Settles</Trans>} value={endTime} />
          )}
          {market.venue === undefined ? null : (
            <Row size="sm" mono={false} label={<Trans>Deployer</Trans>} value={market.venue} />
          )}
        </View>
      )}
      {details.kind === "available" ? (
        <View className="px-gutter pt-3">
          <Button
            variant="link"
            size="regular"
            rightIcon="chevron-forward"
            testID="outcome-detail-full-rules"
            onPress={onOpenRules}
          >
            <Trans>Full rules</Trans>
          </Button>
        </View>
      ) : null}
    </View>
  );
}
