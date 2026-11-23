// EVM ⇄ Core 划转的交易 hash：缩写 + 点按复制完整值（Flow 阶段页用）。
import { Pressable, Text } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { shortenHash } from "@sigla/shared-kernel";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Icon, useCopy } from "../../../../ui";

/** 缩写 hash + 点按复制完整值，限时已复制反馈（同资产详情 Contract）。 */
export function CoreEvmTransferTxHash({ txHash }: { readonly txHash: string }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const { copy, isCopied } = useCopy();
  const copied = isCopied(txHash);

  return (
    <Pressable
      testID="core-evm-transfer-tx-copy"
      accessibilityRole="button"
      accessibilityLabel={copied ? t`Transaction hash copied` : t`Copy transaction hash`}
      hitSlop={8}
      onPress={() => copy(txHash)}
      className="flex-row items-center gap-[7px]"
    >
      <Text
        testID="core-evm-transfer-tx-hash"
        className={`font-mono text-body font-semibold ${copied ? "text-primary" : "text-foreground"}`}
      >
        {shortenHash(txHash)}
      </Text>
      <Icon
        name={copied ? "checkmark" : "copy-outline"}
        size={14}
        color={copied ? colors.primary : colors.text3}
      />
    </Pressable>
  );
}
