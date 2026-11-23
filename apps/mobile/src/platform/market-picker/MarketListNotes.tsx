// 市场列表的说明条：徽章长按后的说明（触屏上 hover 的等价物，spec §3）与 Pre-IPO 子类顶部说明（spec §1.2）。
// 文案与 web 选择器同一 msgid；Pre-launch 转述 HL hyperps 官方文档，Pre-IPO 按部署方文档，均附原文链接。
import type { ReactNode } from "react";
import { Linking, Pressable, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { Button, Icon } from "../../ui";
import { useThemeColors } from "../theme/useThemeColors";
import type { MarketListBadgeInfo } from "./MarketListRow";

/** Pre-launch 徽章说明的出处（spec §3：风险文案必须引自 HL hyperps 官方文档）。 */
const HYPERPS_DOC_URL = "https://hyperliquid.gitbook.io/hyperliquid-docs/trading/hyperps";
/** Pre-IPO 说明条的出处：mainnet preipo 最大部署方 trade[XYZ] 的文档（与 web 同源）。 */
const PRE_IPO_DOC_URL = "https://docs.trade.xyz/perpetuals/markets/pre-ipo-perpetuals";

function InfoNote({
  testID,
  children,
  linkLabel,
  url,
  onClose,
}: {
  readonly testID: string;
  readonly children: ReactNode;
  readonly linkLabel: string;
  readonly url: string;
  readonly onClose?: () => void;
}) {
  const colors = useThemeColors();
  const { t } = useLingui();
  return (
    <View
      testID={testID}
      className="border-hair bg-card mx-gutter mb-2 flex-row gap-2 rounded-md border p-3"
    >
      <View className="min-w-0 flex-1 gap-1.5">
        <Text className="text-muted-foreground text-caption leading-[18px]">{children}</Text>
        <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(url)} hitSlop={6}>
          <Text className="text-primary text-caption font-semibold">{linkLabel}</Text>
        </Pressable>
      </View>
      {onClose ? (
        <Pressable
          testID={`${testID}-close`}
          accessibilityRole="button"
          accessibilityLabel={t({ message: "Close", context: "dialog-action" })}
          onPress={onClose}
          hitSlop={8}
        >
          <Icon accessible={false} name="close" size={14} color={colors.text3} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function BadgeInfoNote({
  testIDPrefix,
  info,
  onClose,
}: {
  readonly testIDPrefix: string;
  readonly info: MarketListBadgeInfo;
  readonly onClose: () => void;
}) {
  const { t } = useLingui();
  if (info.kind === "dex") {
    const dex = info.dex;
    return (
      <View
        testID={`${testIDPrefix}-dex-note`}
        className="border-hair bg-card mx-gutter mb-2 flex-row items-center gap-2 rounded-md border p-3"
      >
        <Text className="text-muted-foreground min-w-0 flex-1 text-caption">
          <Trans>HIP-3 market deployed by {dex}</Trans>
        </Text>
        <Button variant="link" size="small" onPress={onClose}>
          {t({ message: "Close", context: "dialog-action" })}
        </Button>
      </View>
    );
  }
  return (
    // 文案按 HL hyperps 官方说明转述（HYPERPS_DOC_URL），与 web 选择器同一 msgid，不自拟机制。
    <InfoNote
      testID={`${testIDPrefix}-prelaunch-note`}
      linkLabel={t`Read the Hyperliquid hyperps docs`}
      url={HYPERPS_DOC_URL}
      onClose={onClose}
    >
      <Trans>
        Pre-launch markets are Hyperliquid-only perps (hyperps) with no underlying spot or index
        oracle. The oracle price is an 8-hour EMA of the market&apos;s own mark price, so funding
        can strongly push against recent price moves. They convert to standard perps shortly after
        the asset lists on major spot exchanges.
      </Trans>
    </InfoNote>
  );
}

export function PreIpoNote({ testIDPrefix }: { readonly testIDPrefix: string }) {
  const { t } = useLingui();
  return (
    <InfoNote
      testID={`${testIDPrefix}-preipo-note`}
      linkLabel={t`Read the trade[XYZ] Pre-IPO docs`}
      url={PRE_IPO_DOC_URL}
    >
      <Trans>
        Pre-IPO perps track a private company&apos;s anticipated public listing. They are not shares
        or IPO allocations; until listing, prices come from the deployer&apos;s internal oracle, and
        the contract converts to a standard equity perp after the stock starts trading.
      </Trans>
    </InfoNote>
  );
}
