// 开实盘流程第 2 步「设置」（SIGLA-2053，钉稿 `mobile-live-start` step=setup）：版本与运行配置照抄（模拟部署或最近一次回测的），
// 只能改初始资金与回撤上限；杠杆来自运行配置、逐仓。校验在 `useLiveStartForm`。2026-11-18 策略 UI 评审第 4 批：分组标题句首大写，
// 只留回撤上限一个 ⓘ（实盘必填），初始资金与杠杆的说明写成字段下 / 行内的一行小字；回撤上限并进 Risk 组。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { formatDate, withThousands } from "@sigla/shared-kernel";
import type { LiveStartReport } from "@sigla/strategy";

import { Callout, Card, Field, FieldError, SettingsRow } from "../../../ui";
import { InfoButton, SectionHeader, type StrategyInfoTopic } from "../StrategyInfo";
import { liveStartInfo } from "./liveStartCopy";
import type { LiveStartForm } from "./useLiveStartForm";

export function LiveStartSetup({
  report,
  form,
  onInfo,
}: {
  readonly report: LiveStartReport;
  readonly form: LiveStartForm;
  readonly onInfo: (topic: StrategyInfoTopic) => void;
}) {
  const { t, i18n } = useLingui();
  const { subject, facts } = report;
  const { config } = subject;
  const params = Object.entries(config.params)
    .map(([name, value]) => `${name} ${String(value)}`)
    .join(" · ");
  return (
    <View>
      {subject.fromDeploymentId === null ? null : (
        <Callout tone="info" size="md" title={t`Copied from paper deployment`}>
          {t`The paper deployment keeps running.`}
        </Callout>
      )}

      <SectionHeader title={t`Strategy`} />
      <Card pad="none" className="overflow-hidden">
        <SettingsRow
          label={t`Version`}
          value={i18n._(
            msg({
              message: `v${ph({ number: subject.versionNumber })} · ${ph({ date: formatDate(subject.versionCreatedAt, i18n.locale) })}`,
            }),
          )}
        />
        <SettingsRow label={t`Market`} value={`${config.coin} · ${config.interval}`} />
        <SettingsRow label={t`Parameters`} sub={params === "" ? t`Defaults` : params} last />
      </Card>

      <SectionHeader title={t`Capital`} />
      <Field
        label={t`Initial capital`}
        value={form.capital}
        onChangeText={form.setCapital}
        inputMode="decimal"
        unit="USDC"
        testID="live-start-capital"
      />
      <View className="mt-[7px] gap-[4px] px-gutter">
        {form.capitalError === null ? null : (
          <FieldError testID="live-start-capital-error">{form.capitalError}</FieldError>
        )}
        {form.capitalError === null && facts.account !== null ? (
          <Text className="text-label text-text-3">
            {i18n._(
              msg({
                message: `${ph({ available: withThousands(facts.account.availableUsdc) })} USDC available. Nothing is moved or locked.`,
              }),
            )}
          </Text>
        ) : null}
        {form.capitalError === null && form.capitalNote !== null ? (
          <Text className="text-label text-warning" testID="live-start-capital-note">
            {form.capitalNote}
          </Text>
        ) : null}
      </View>

      <SectionHeader title={t`Risk`} />
      <Card pad="none" className="overflow-hidden">
        <SettingsRow
          label={t`Leverage`}
          sub={t`Isolated: a liquidation only affects this position.`}
          value={i18n._(msg({ message: `${ph({ leverage: config.leverage })}× · Isolated` }))}
          last
        />
      </Card>
      <View className="mt-[12px]">
        <Field
          label={t`Drawdown cap`}
          value={form.drawdown}
          onChangeText={form.setDrawdown}
          inputMode="decimal"
          unit="%"
          testID="live-start-drawdown"
        />
      </View>
      <View className="mt-[7px] px-gutter">
        {form.drawdownError !== null ? (
          <FieldError testID="live-start-drawdown-error">{form.drawdownError}</FieldError>
        ) : (
          <View className="flex-row items-center gap-[4px]">
            <Text className="text-label text-text-3">{t`Required for live · 5–90%`}</Text>
            <InfoButton
              label={t`About the drawdown cap`}
              onPress={() => onInfo(liveStartInfo(i18n, "drawdown"))}
              testID="live-start-info-drawdown"
            />
          </View>
        )}
      </View>
    </View>
  );
}
