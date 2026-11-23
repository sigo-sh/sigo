// 库页底部（SIGLA-2482 / SIGLA-2484）：最近活动（库状态变化的审计，新的在前，含删 bot 致自动停用）+ 容量行（数量与当前内容，物理存储不显示）。
import type { MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import type { BotOwnerSession, BotView } from "@sigla/bot";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  formatDateTime,
  type MarketDataDemand,
} from "@sigla/shared-kernel";
import {
  useBotSkillActivity,
  useBotSkillUsage,
  type SkillActivityView,
  type SkillSummary,
} from "@sigla/skills";
import { SettingsGroup, SettingsSection } from "@sigla/uikit";

const DEMAND: MarketDataDemand = ACTIVE_MARKET_DATA_DEMAND;

const INVOCATION_LABELS: Readonly<Record<SkillSummary["invocation"], MessageDescriptor>> = {
  model_and_owner: msg`Bots and you`,
  owner_only: msg`Only when you ask`,
};

/** 一条库状态变化的文字（skill 名在第二行）。 */
function useActivityText(bots: readonly BotView[]): (event: SkillActivityView) => string {
  const { t, i18n } = useLingui();
  const botName = (botId: string | null) =>
    (botId === null ? undefined : bots.find((bot) => bot.botId === botId)?.name) ?? null;
  return (event) => {
    switch (event.field) {
      case "enabled":
        if (event.reason === "bot_deleted") return t`Turned off: the bots it was for were deleted`;
        if (event.reason === "scan_rejected")
          return t`Turned off: a safety check flagged its content`;
        if (event.reason === "untrusted_without_catalog_description") {
          return t`Turned off: its new version is unverified and has no catalog description`;
        }
        return event.enabled === true ? t`Turned on` : t`Turned off`;
      case "scope": {
        if (event.scopeMode === "all_bots") return t`Visible to all bots`;
        const count = event.scopeBotIds.length;
        const only = count === 1 ? botName(event.scopeBotIds[0] ?? null) : null;
        if (only === null && count === 1) return t`Visible to one bot`;
        return only === null
          ? i18n._(msg({ message: `Visible to ${ph({ count })} bots` }))
          : i18n._(msg({ message: `Visible to ${ph({ bot: only })}` }));
      }
      case "invocation": {
        const mode = event.invocation === null ? "" : i18n._(INVOCATION_LABELS[event.invocation]);
        return i18n._(msg({ message: `How it’s used: ${ph({ mode })}` }));
      }
      case "locked":
        return event.locked === true ? t`Locked` : t`Unlocked`;
      case "catalog_description":
        return t`Catalog description changed`;
    }
  };
}

export function SkillActivitySection({
  session,
  bots,
}: {
  readonly session: BotOwnerSession;
  readonly bots: readonly BotView[];
}) {
  const { t, i18n } = useLingui();
  const activity = useBotSkillActivity(session, DEMAND);
  const text = useActivityText(bots);
  const events = activity.data ?? [];
  return (
    <SettingsSection title={t`Recent activity`} data-testid="bot-skills-activity">
      <SettingsGroup>
        {events.length === 0 ? (
          <div className="text-label text-muted-foreground px-3 py-2.5">{t`No activity yet.`}</div>
        ) : (
          events.map((event) => (
            <div
              key={event.seq}
              className="flex flex-col gap-0.5 px-3 py-2"
              data-testid={`bot-skills-activity-${event.field}`}
            >
              <span className="text-body">{text(event)}</span>
              <span className="text-label text-muted-foreground">
                {[
                  event.label ?? t`Deleted skill`,
                  formatDateTime(Date.parse(event.at), i18n.locale),
                ].join(" · ")}
              </span>
            </div>
          ))
        )}
      </SettingsGroup>
    </SettingsSection>
  );
}

/** 容量行：所有者 skill 数量与当前内容字符数各自的现用 / 上限（不按去重，历史不计）。 */
export function SkillUsageRow({ session }: { readonly session: BotOwnerSession }) {
  const { i18n } = useLingui();
  const usage = useBotSkillUsage(session, DEMAND).data ?? null;
  if (usage === null) return null;
  const count = i18n.number(usage.count);
  const countLimit = i18n.number(usage.countLimit);
  const chars = i18n.number(usage.contentChars);
  const charsLimit = i18n.number(usage.contentCharsLimit);
  return (
    <p className="text-muted-foreground text-label" data-testid="bot-skills-usage">
      <Trans>
        {count} of {countLimit} skills · {chars} of {charsLimit} characters
      </Trans>
    </p>
  );
}
