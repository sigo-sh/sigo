// 库页底部（SIGLA-2495）：「允许 bot 写 skill」开关 + 最近活动（库状态变化，新的在前）+ 容量行。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotView } from "@sigla/bot";
import { formatDateTime, type MarketDataDemand } from "@sigla/shared-kernel";
import {
  useBotSkillActivity,
  useBotSkillUsage,
  useBotSkillWritesEnabled,
  useSetBotSkillSettings,
} from "@sigla/skills";

import { notify } from "../../../../platform/feedback/feedback";
import type { UserSessionMetadata } from "../../../../platform/users/userSessionAccess";
import { SettingsGroup, SettingsRow, Toggle } from "../../../../ui";
import { activityText } from "../skillListCopy";

export function SkillsLibraryFooter({
  session,
  demand,
  bots,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly demand: MarketDataDemand;
  readonly bots: readonly BotView[];
}) {
  const { t, i18n } = useLingui();
  const activity = useBotSkillActivity(session, demand).data ?? [];
  const usage = useBotSkillUsage(session, demand).data ?? null;
  const writes = useBotSkillWritesEnabled(session, demand);
  const setSettings = useSetBotSkillSettings(session);
  return (
    <>
      <SettingsGroup
        footer={t`Bots can save and update skills when you ask. You can undo each change.`}
      >
        <SettingsRow
          testID="bot-skills-allow-bot-writes"
          label={t`Allow bots to write skills`}
          last
          control={
            <Toggle
              on={writes.data ?? true}
              testID="bot-skills-allow-bot-writes-toggle"
              accessibilityLabel={t`Allow bots to write skills`}
              disabled={writes.data === undefined || setSettings.isPending}
              onChange={(botWritesEnabled) =>
                setSettings.mutate(
                  { botWritesEnabled },
                  {
                    onError: () =>
                      notify(t`Couldn’t save. Check your connection and try again.`, "error"),
                  },
                )
              }
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup
        caption={t`Recent activity`}
        {...(usage === null
          ? {}
          : {
              footer: i18n._(
                msg({
                  message: `${ph({ count: i18n.number(usage.count) })} of ${ph({ countLimit: i18n.number(usage.countLimit) })} skills · ${ph({ chars: i18n.number(usage.contentChars) })} of ${ph({ charsLimit: i18n.number(usage.contentCharsLimit) })} characters`,
                }),
              ),
            })}
      >
        {activity.length === 0 ? (
          <SettingsRow testID="bot-skills-activity-empty" label={t`No activity yet.`} last />
        ) : (
          activity
            .slice(0, 10)
            .map((event, index, list) => (
              <SettingsRow
                key={event.seq}
                testID={`bot-skills-activity-${event.field}`}
                label={activityText(i18n, event, bots)}
                sub={[
                  event.label ?? t`Deleted skill`,
                  formatDateTime(Date.parse(event.at), i18n.locale),
                ].join(" · ")}
                last={index === list.length - 1}
              />
            ))
        )}
      </SettingsGroup>
    </>
  );
}
