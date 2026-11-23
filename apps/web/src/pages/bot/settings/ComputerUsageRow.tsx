// 设置页 Usage 区的云电脑用量行（ADR-0255 §3，稿 `web-bot-settings` · 用量区「Computer · 23 min today」）：只给今日运行分钟，
// 不给美元数；托管与 BYOK 的说明各一句（BYOK 只有云电脑扣平台额度）。没有云电脑权益（分钟数为 null）不显示。
import { Trans, useLingui } from "@lingui/react/macro";
import { Monitor } from "lucide-react";

import type { ModelAccessMode } from "@sigla/agent-tooling";
import type { ModelUsageView } from "@sigla/bot";
import { computerMinutesToday } from "@sigla/execution-target/shell";

export function ComputerUsageRow({
  mode,
  usage,
}: {
  readonly mode: ModelAccessMode;
  readonly usage: ModelUsageView;
}) {
  const { t } = useLingui();
  const minutes = computerMinutesToday(usage);
  if (minutes === null) return null;
  return (
    <span
      data-testid="bot-settings-computer-usage"
      className="bg-fill-2 rounded-container text-label flex items-center gap-2 px-3 py-2"
    >
      <Monitor className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
      <span className="text-muted-foreground flex-1">
        {mode === "hosted"
          ? t`Computer · uses the same daily limit`
          : t`Computer · counts toward your daily limit, even with your own key`}
      </span>
      <span className="font-medium">
        <Trans>{minutes} min today</Trans>
      </span>
    </span>
  );
}
