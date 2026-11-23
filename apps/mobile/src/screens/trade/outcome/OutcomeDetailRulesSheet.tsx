// 详情页「Full rules」sheet（SIGLA-2167）：把内核 ACL 归一化的结算说明收起，点 About 里的链接才展开。
// 规则文案是协议给定的事实（`settlementDetails`），事实不足时如实说明，不拿标题或稿文案顶替。
import { Text, useWindowDimensions, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { OutcomeBrowseMarket } from "@sigla/outcome";

import {
  Sheet,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  type SheetController,
} from "../../../ui";

export function OutcomeDetailRulesSheet({
  controller,
  market,
}: {
  readonly controller: SheetController<void>;
  readonly market: OutcomeBrowseMarket;
}) {
  const { t } = useLingui();
  const { height } = useWindowDimensions();
  const details = market.settlementDetails;
  return (
    <Sheet controller={controller} testID="outcome-detail-rules-sheet">
      <SheetHeader title={t`Full rules`} />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-3 px-5 pb-8"
      >
        <Text className="text-title font-bold text-foreground">{details.title}</Text>
        {details.kind === "available" ? (
          <>
            <Text className="text-body leading-5 text-muted-foreground">{details.summary}</Text>
            {details.rules.map((rule, index) => (
              <View key={rule.label} className="gap-1">
                <Text className="text-body font-semibold text-foreground">{rule.label}</Text>
                <Text className="text-body leading-5 text-muted-foreground">
                  {index + 1}. {rule.description}
                </Text>
              </View>
            ))}
            {details.conclusion === undefined ? null : (
              <Text className="text-body font-medium leading-5 text-foreground">
                {details.conclusion}
              </Text>
            )}
          </>
        ) : (
          <Text
            testID="outcome-detail-rules-sheet-unavailable"
            className="text-body leading-5 text-muted-foreground"
          >
            <Trans>Settlement details are unavailable for this market.</Trans>
          </Text>
        )}
      </SheetScrollView>
    </Sheet>
  );
}
