// 回测报告（`StrategyBacktestScreen`，2026-11-18 策略 UI 评审第 2 批）的两个小件：卡底的展开 / 收起行（More metrics 与失败
// Details 共用），以及失败卡——一句人话（出错的行 + 消息；与源码无关的错误写失败标签），错误码、行列与出错的 K 线默认收起。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatDateTime } from "@sigla/shared-kernel";
import type { BacktestRecord } from "@sigla/strategy";
import { backtestFailureLabel } from "@sigla/strategy/shell";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Card, Icon } from "../../../ui";

/** 卡底的展开 / 收起行（More metrics、Details 共用）。 */
export function ExpandToggle({
  open,
  openLabel,
  closedLabel,
  onPress,
  testID,
}: {
  readonly open: boolean;
  readonly openLabel: string;
  readonly closedLabel: string;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      className="h-[36px] flex-row items-center justify-center gap-[4px] border-t border-hair"
      testID={testID}
    >
      <Text className="text-label font-semibold text-muted-foreground">
        {open ? openLabel : closedLabel}
      </Text>
      <Icon name={open ? "chevron-up" : "chevron-down"} size={13} color={colors.text3} />
    </Pressable>
  );
}

/** 失败的回测：一句人话（出错的行 + 消息，与源码无关的写失败标签），错误码、行列与出错的 K 线收进 Details。 */
export function FailureCard({ error }: { readonly error: BacktestFailure }) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const [open, setOpen] = useState(false);
  const sentence =
    error.location === null
      ? i18n._(
          msg({
            message: `${ph({ label: i18n._(backtestFailureLabel(error.code)) })}: ${ph({ message: error.message })}`,
          }),
        )
      : i18n._(
          msg({
            message: `The script failed at line ${ph({ line: error.location.line })}: ${ph({ message: error.message })}`,
          }),
        );
  const where = [
    error.location === null
      ? null
      : i18n._(
          msg({
            message: `Line ${ph({ line: error.location.line })}, column ${ph({ column: error.location.column })}`,
          }),
        ),
    error.barTime === null
      ? null
      : i18n._(
          msg({
            message: `candle ${ph({ when: formatDateTime(error.barTime, i18n.locale) })} UTC`,
          }),
        ),
  ].filter((part) => part !== null);
  return (
    <Card pad="none" className="mt-[16px] overflow-hidden" testID="strategy-backtest-failed">
      <View className="gap-[10px] px-[14px] py-[16px]">
        <View className="flex-row items-center gap-[8px]">
          <Icon name="alert-circle" size={20} color={colors.short} />
          <Text className="text-title font-bold text-foreground">{t`Backtest failed`}</Text>
        </View>
        <Text className="text-body text-foreground">{sentence}</Text>
        {open ? (
          <View
            className="gap-[6px] border-t border-hair pt-[10px]"
            testID="strategy-backtest-failure-details"
          >
            <View className="self-start rounded-xs bg-fill-2 px-[6px] py-[2px]">
              <Text className="font-mono text-label text-short">{error.code}</Text>
            </View>
            {where.length === 0 ? null : (
              <Text className="text-label text-muted-foreground">{where.join(" · ")}</Text>
            )}
          </View>
        ) : null}
      </View>
      <ExpandToggle
        open={open}
        openLabel={t`Hide details`}
        closedLabel={t`Details`}
        onPress={() => setOpen(!open)}
        testID="strategy-backtest-failure-toggle"
      />
    </Card>
  );
}

type BacktestFailure = Extract<BacktestRecord["outcome"], { status: "failed" }>["error"];
