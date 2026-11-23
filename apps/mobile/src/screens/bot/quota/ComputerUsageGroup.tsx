// 用量页的云电脑用量（ADR-0255 §3，稿 `mobile-bot-usage`「Computer today · 23 min」）：只给今日运行分钟，不给美元数；
// 分组注释按接入方式各一句（BYOK 只有云电脑扣平台额度）。没有云电脑权益（分钟数为 null）不显示。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ModelAccessMode } from "@sigla/agent-tooling";
import type { ModelUsageView } from "@sigla/bot";
import { computerMinutesToday } from "@sigla/execution-target/shell";

import { SettingsGroup, SettingsRow } from "../../../ui";

export function ComputerUsageGroup({
  mode,
  usage,
}: {
  readonly mode: ModelAccessMode;
  readonly usage: ModelUsageView;
}) {
  const { t, i18n } = useLingui();
  const minutes = computerMinutesToday(usage);
  if (minutes === null) return null;
  return (
    <SettingsGroup
      footer={
        mode === "byok"
          ? t`Time your bots’ computer ran. It counts toward the daily limit even with your own key.`
          : t`Time your bots’ computer ran. It uses the same daily limit as chat.`
      }
    >
      <SettingsRow
        testID="bot-usage-computer-today"
        label={t`Computer today`}
        value={i18n._(msg({ message: `${ph({ minutes })} min` }))}
        last
      />
    </SettingsGroup>
  );
}
