// Explore › Earn 的两份历史行（SIGLA-1047）—— 对照设计稿 explore-earn.jsx 的 Interest / Action History 行；
// 字段集同 web：Interest = Time / Asset / Paid / Earned（0 显示 `--`）；Earn Action History = Time（explorer
// 链接）/ Status / Action / Source / Destination / Account Value Change / Fee（borrowLend 无手续费，恒 `--`）。
// 行投影与数量格式化全来自 `@sigla/lending`，本层只排版与着色。
import { Linking, Pressable, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type { EarnActionDisplayRow, EarnInterestDisplayRow } from "@sigla/lending";
import { formatDateTime } from "@sigla/shared-kernel";

import { platformRuntime } from "../../../boot/platformRuntime";
import { signTone } from "../../../platform/format/signedTone";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon, SignedText } from "../../../ui";
import { LOCATION_LABEL, OPERATION_LABEL } from "./earnActionCopy";

/** 官方：0 显示 `--`，否则按 token `weiDecimals` 带符号着色。 */
function InterestAmount({
  label,
  value,
  text,
  testID,
}: {
  readonly label: string;
  readonly value: BigNumber;
  /** 按 token `weiDecimals` 向下截断的金额串（读模型给出）。 */
  readonly text: string;
  readonly testID: string;
}) {
  return (
    <View className="flex-row items-baseline justify-end gap-1.5">
      <Text className="font-normal text-label text-muted-foreground">{label}</Text>
      <SignedText testID={testID} mono tone={signTone(value)} text={value.isZero() ? "--" : text} />
    </View>
  );
}

export function EarnInterestRowView({ row }: { readonly row: EarnInterestDisplayRow }) {
  const { t, i18n } = useLingui();
  return (
    <View
      testID={`earn-interest-row-${row.id}`}
      className="flex-row items-center gap-3 border-b border-hair px-1 py-[11px]"
    >
      <View className="min-w-0 flex-1">
        <Text className="text-body font-bold text-foreground">{row.asset}</Text>
        <Text className="mt-0.5 font-mono text-label text-muted-foreground">
          {formatDateTime(row.time, i18n.locale)}
        </Text>
      </View>
      <View className="gap-0.5">
        <InterestAmount
          label={t`Paid`}
          value={row.paid}
          text={row.paidText}
          testID={`earn-interest-paid-${row.id}`}
        />
        <InterestAmount
          label={t`Earned`}
          value={row.earned}
          text={row.earnedText}
          testID={`earn-interest-earned-${row.id}`}
        />
      </View>
    </View>
  );
}

export function EarnActionRowView({ row }: { readonly row: EarnActionDisplayRow }) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  return (
    <View
      testID={`earn-action-row-${row.id}`}
      className="flex-row items-center gap-3 border-b border-hair px-1 py-[11px]"
    >
      <View className="min-w-0 flex-1">
        <Text className="text-body font-bold text-foreground">
          {i18n._(OPERATION_LABEL[row.operation])}{" "}
          <Text className="font-semibold text-muted-foreground">{row.asset}</Text>
        </Text>
        <Text className="font-normal mt-0.5 text-label text-muted-foreground">
          {i18n._(LOCATION_LABEL[row.source])} → {i18n._(LOCATION_LABEL[row.destination])}
        </Text>
        <Pressable
          testID={`earn-action-explorer-${row.id}`}
          accessibilityRole="link"
          accessibilityLabel={t`View transaction`}
          hitSlop={6}
          onPress={() => void Linking.openURL(platformRuntime.network.getExplorerTxUrl(row.hash))}
          className="mt-0.5 flex-row items-center gap-1 self-start"
        >
          <Text className="font-mono text-label text-muted-foreground">
            {formatDateTime(row.time, i18n.locale)}
          </Text>
          <Icon name="open-outline" size={11} color={colors.primary} />
        </Pressable>
      </View>
      <View className="shrink-0 items-end">
        <SignedText
          testID={`earn-action-change-${row.id}`}
          mono
          tone={signTone(row.accountValueChange)}
          text={row.valueChangeText}
        />
        <Text className="font-normal mt-0.5 text-label text-muted-foreground">
          <Trans>Completed</Trans> · <Trans>Fee</Trans> --
        </Text>
      </View>
    </View>
  );
}
