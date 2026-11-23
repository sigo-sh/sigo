// 设置页「执行端」区（SIGLA-2245 / 2264，规格 `docs/bot/desktop-node.md` §10.1）：只做分区的标题与说明，
// 名单与详情由 `@/platform/bot/desktop-nodes/DesktopNodesPanel` 渲染（交易页侧栏共用同一份）。
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { DesktopNodesPanel } from "@/platform/bot/desktop-nodes/DesktopNodesPanel";

import { SettingsSection } from "./SettingsSection";

export function ExecutionSection({
  session,
  demand,
}: {
  readonly session: BotOwnerSession;
  readonly demand: MarketDataDemand;
}) {
  const { t } = useLingui();
  return (
    <SettingsSection
      title={t`Where bots run`}
      description={t`Computers your bots can read pages, read files and run commands on. None of them can sign or move funds.`}
      testId="bot-settings-execution"
    >
      <DesktopNodesPanel
        session={session}
        demand={demand}
        showTitle={false}
        showDescription={false}
      />
    </SettingsSection>
  );
}
