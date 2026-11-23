// 开实盘流程第 1 步「检查」（SIGLA-2053，钉稿 `mobile-live-start` step=checks）：要开的部署一张卡（旁边是全流程第一个 ⓘ「上真钱
// 意味着什么」）；一条提示（全过「Ready to go live」/ 有和初始资金无关的行没过「n 条要处理」/ 只有资金类没过「到下一步降资金」/ 清单外
// 的原因单列、可重试）；清单按稿分组（句首大写的分组标题），每行状态图标 + 标题 + 数字，没过给一句原因与修复链接，行上不挂 ⓘ
//（2026-11-18 策略 UI 评审第 4 批）。走不走得下去、各类没过几条都由后端给（`blocked` / `failing`）。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";

import type { LiveStartReport } from "@sigla/strategy";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Callout, Card, Coin, Icon, Tag } from "../../../ui";
import { InfoButton, SectionHeader, type StrategyInfoTopic } from "../StrategyInfo";
import { liveStartInfo, liveStartProblem } from "./liveStartCopy";
import type { LiveStartFix, LiveStartGroup, LiveStartRow } from "./liveStartRows";

export function LiveStartChecks({
  report,
  groups,
  onFix,
  onInfo,
  onRetry,
}: {
  readonly report: LiveStartReport;
  readonly groups: readonly LiveStartGroup[];
  readonly onFix: (fix: LiveStartFix) => void;
  readonly onInfo: (topic: StrategyInfoTopic) => void;
  readonly onRetry: () => void;
}) {
  const { t, i18n } = useLingui();
  const { subject } = report;
  const { coin, interval } = subject.config;
  return (
    <View>
      {/* 身份卡写法同部署各 sheet（第 3 批）：名字 + 「BTC · 1h · v3」+ 模式 Tag */}
      <Card pad="md" className="flex-row items-center gap-[12px]">
        <Coin sym={coin} size={36} />
        <View className="min-w-0 flex-1 gap-[2px]">
          <Text numberOfLines={1} className="text-body font-semibold text-foreground">
            {subject.scriptName}
          </Text>
          <Text className="text-label text-muted-foreground">
            {i18n._(
              msg({
                message: `${ph({ market: `${coin} · ${interval}` })} · v${ph({ number: subject.versionNumber })}`,
              }),
            )}
          </Text>
        </View>
        <Tag tone="accent">{t`Live`}</Tag>
        <InfoButton
          label={t`About going live`}
          onPress={() => onInfo(liveStartInfo(i18n, "live"))}
          testID="live-start-info-live"
        />
      </Card>

      <View className="mt-[16px]">
        <ChecksNotice report={report} onRetry={onRetry} />
      </View>

      {groups.map((group) => (
        <View key={group.key} testID={`live-start-group-${group.key}`}>
          <SectionHeader title={group.title} />
          <Card pad="none" className="overflow-hidden">
            {group.rows.map((row, index) => (
              <CheckRow
                key={row.code}
                row={row}
                last={index === group.rows.length - 1}
                onFix={onFix}
              />
            ))}
          </Card>
          {group.note === null ? null : (
            <Text className="mt-[7px] px-gutter text-label text-text-3">{group.note}</Text>
          )}
        </View>
      ))}
    </View>
  );
}

/** 清单上方的一条提示，按后端给的结论挑。 */
function ChecksNotice({
  report,
  onRetry,
}: {
  readonly report: LiveStartReport;
  readonly onRetry: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const { problems, failing } = report;
  const blocking = failing.blocking;
  if (problems.length > 0)
    return (
      <Callout
        tone="short"
        size="md"
        alert
        title={t`Couldn’t finish the checks`}
        testID="live-start-problems"
        footer={
          <Text
            accessibilityRole="button"
            onPress={onRetry}
            className="text-body font-semibold text-info"
            testID="live-start-retry"
          >
            {`${t`Try again`} ›`}
          </Text>
        }
      >
        {problems.map((problem) => liveStartProblem(i18n, problem)).join("\n")}
      </Callout>
    );
  if (blocking > 0)
    return (
      <Callout
        tone="short"
        size="md"
        alert
        title={
          <Plural value={blocking} one="# check needs attention" other="# checks need attention" />
        }
        testID="live-start-blocked"
      >
        {t`Fix them to continue.`}
      </Callout>
    );
  if (failing.capital > 0)
    return (
      <Callout
        tone="warning"
        size="md"
        title={t`Initial capital is too high`}
        testID="live-start-capital-warning"
      >
        {t`Lower it in the next step.`}
      </Callout>
    );
  return (
    <View className="flex-row items-start gap-[10px] px-[16px]" testID="live-start-ready">
      <Icon name="checkmark-circle" size={20} color={colors.long} />
      <View className="flex-1 gap-[2px]">
        <Text className="text-body font-semibold text-foreground">{t`Ready to go live`}</Text>
        <Text className="text-label text-muted-foreground">{t`Warnings don’t block the start.`}</Text>
      </View>
    </View>
  );
}

/** 每种状态的图标与配色（通过 = 涨色、没过 = 跌色、警告 = warning）。 */
const STATUS_ICON = {
  pass: { name: "checkmark-circle", color: "long" },
  fail: { name: "alert-circle", color: "short" },
  warn: { name: "warning-outline", color: "warning" },
} as const satisfies Record<LiveStartRow["status"], { name: string; color: string }>;

function CheckRow({
  row,
  last,
  onFix,
}: {
  readonly row: LiveStartRow;
  readonly last: boolean;
  readonly onFix: (fix: LiveStartFix) => void;
}) {
  const colors = useThemeColors();
  const { fix } = row;
  const icon = STATUS_ICON[row.status];
  return (
    <View
      testID={`live-start-check-${row.code}`}
      className={`flex-row items-start gap-[12px] px-[16px] py-[12px] ${last ? "" : "border-b border-hair"}`}
    >
      <View className="pt-[1px]">
        <Icon name={icon.name} size={20} color={colors[icon.color]} />
      </View>
      <View className="min-w-0 flex-1 gap-[2px]">
        <Text className="text-body font-semibold text-foreground">{row.title}</Text>
        {row.detail === null ? null : (
          <Text className="text-label text-muted-foreground">{row.detail}</Text>
        )}
        {fix === null ? null : (
          <Pressable
            accessibilityRole="button"
            onPress={() => onFix(fix.to)}
            testID={`live-start-fix-${row.code}`}
            className="mt-[4px] flex-row items-center gap-[2px] self-start"
          >
            <Text className="text-body font-semibold text-info">{fix.label}</Text>
            <Icon name="chevron-forward" size={13} color={colors.info} />
          </Pressable>
        )}
      </View>
    </View>
  );
}
