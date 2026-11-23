// 浏览页「Your outcomes」持仓摘要条（SIGLA-2166，照稿 `mobile-trade-outcome`）：只在有持仓 / 挂单时出现，
// 点按进 History。行数与合计来自与交易面 / Portfolio 同一份读（`useOutcomePositions` +
// 跨市场挂单投影），合计由 `@sigla/outcome` 的 `useOutcomePositions` 读模型算好（BigNumber）。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useOutcomePositions } from "@sigla/outcome";

import { useAuthedAddress } from "../../../../platform/auth/AuthGate";
import { signTone } from "../../../../platform/format/signedTone";
import { formatOfficialUsd, formatSignedUsd } from "../../../../platform/format/usd";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Card, Icon, SignedText } from "../../../../ui";
import { useOutcomeOpenOrdersRead } from "../useOutcomeOpenOrdersRead";

export function OutcomeBrowsePositionSummary() {
  const router = useRouter();
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const address = useAuthedAddress();
  const demand = useScreenDemand();
  const { positions, summary } = useOutcomePositions(address, demand);
  const orders = useOutcomeOpenOrdersRead(address, false);

  const positionCount = positions.length;
  const orderCount = orders.rows.length;
  // 两个计数都没到「有」的时候不占版面：加载中印 0 会被读成「没有持仓」。
  if (positionCount === 0 && orderCount === 0) return null;

  return (
    <Card
      pad="row"
      testID="outcome-browse-position-summary"
      onPress={() => router.push("/history")}
      className="mx-gutter mt-2.5 flex-row items-center gap-3"
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-label text-muted-foreground">{t`Your outcomes`}</Text>
        <Text className="text-body font-bold text-foreground">
          <Plural value={positionCount} one="# position" other="# positions" />
          {" · "}
          <Plural value={orderCount} one="# open order" other="# open orders" />
        </Text>
      </View>
      <View className="items-end gap-0.5">
        <SignedText
          size="sm"
          mono
          weight="bold"
          tone={summary.pnl === null ? "neutral" : signTone(summary.pnl)}
          text={formatSignedUsd(summary.pnl ?? undefined)}
        />
        <Text className="font-mono text-label text-muted-foreground">
          {i18n._(
            msg({
              message: `Value ${ph({ value: formatOfficialUsd(summary.value ?? undefined) })}`,
            }),
          )}
        </Text>
      </View>
      <Icon accessible={false} name="chevron-forward" size={16} color={colors.text3} />
    </Card>
  );
}
