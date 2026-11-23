// 收款地址块（SIGLA-1483）：QR + 完整地址 + 复制，三件**不可拆**——任何展示收款地址的地方都经这一块，
// 不出现「只有 QR」或「只有可复制文本」的半截形态（用户核对的是同一份地址，防投毒）。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon, QrCard, useCopy } from "../../ui";

export function ReceiveAddressBlock({
  address,
  title,
  testID,
}: {
  readonly address: string;
  /** 地址卡标题（「你的 Arbitrum USDC 充值地址」之类），调用方本地化。 */
  readonly title: string;
  readonly testID?: string;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const { copy, isCopied } = useCopy();
  const copied = isCopied(address);
  return (
    <View testID={testID} className="gap-3">
      <QrCard value={address} className="my-2 self-center" />
      <View
        // radius-exempt: 地址块圆角 12，稿 `mobile-deposit` / `mobile-withdraw`
        className="gap-1.5 rounded-[12px] bg-fill-2 px-3.5 py-[13px]"
      >
        <Text className="font-semibold text-caption text-text-3">{title}</Text>
        {/* 完整地址折行、可框选核对（防投毒）；复制只落在图标上。 */}
        <View className="flex-row items-start gap-2.5">
          <Text selectable className="flex-1 font-mono text-body font-semibold text-foreground">
            {address}
          </Text>
          <Pressable
            testID="deposit-address-copy"
            accessibilityRole="button"
            accessibilityLabel={copied ? t`Address copied` : t`Copy address`}
            onPress={() => copy(address)}
            hitSlop={8}
          >
            <Icon
              name={copied ? "checkmark" : "copy-outline"}
              size={16}
              color={copied ? colors.primary : colors.mutedForeground}
            />
          </Pressable>
        </View>
      </View>
    </View>
  );
}
