// Skill 库页与详情共用的小段文字（SIGLA-2495）：可见范围摘要、库活动一行字、官方条目标题、调用方式名。纯函数 + lingui，不读数据。
import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import type { BotView } from "@sigla/bot";
import type { SkillActivityView, SkillInvocation, SkillScope } from "@sigla/skills";

import { officialSkillCopyOf } from "../officialSkillCopy";

export const INVOCATION_LABELS: Readonly<Record<SkillInvocation, MessageDescriptor>> = {
  model_and_owner: msg`Bots and you`,
  owner_only: msg`Only when you ask`,
};

/** 可见范围摘要：全部 bot / 一个 bot 的名字 / N 个 bot / 没有 bot（删 bot 后变空）。 */
export function scopeSummary(i18n: I18n, scope: SkillScope, bots: readonly BotView[]): string {
  if (scope.mode === "all_bots") return i18n._(msg`All bots`);
  const count = scope.botIds.length;
  if (count === 0) return i18n._(msg`No bots`);
  if (count === 1) {
    const only = bots.find((bot) => bot.botId === scope.botIds[0]);
    if (only !== undefined) return only.name;
  }
  return i18n._(msg({ message: `${ph({ count })} bots` }));
}

/** 官方 key → 本地化标题（本端不认识的 key 退回 key）。 */
export function officialTitle(i18n: I18n, key: string): string {
  const copy = officialSkillCopyOf(key);
  return copy === null ? key : i18n._(copy.title);
}

/** 一条库状态变化的文字（skill 名另起一行）。 */
export function activityText(
  i18n: I18n,
  event: SkillActivityView,
  bots: readonly BotView[],
): string {
  switch (event.field) {
    case "enabled":
      if (event.reason === "bot_deleted") {
        return i18n._(msg`Turned off: the bots it was for were deleted`);
      }
      if (event.reason === "scan_rejected") {
        return i18n._(msg`Turned off: a safety check flagged its content`);
      }
      if (event.reason === "untrusted_without_catalog_description") {
        return i18n._(
          msg`Turned off: its new version is unverified and has no catalog description`,
        );
      }
      return event.enabled === true ? i18n._(msg`Turned on`) : i18n._(msg`Turned off`);
    case "scope": {
      if (event.scopeMode === "all_bots") return i18n._(msg`Visible to all bots`);
      const count = event.scopeBotIds.length;
      const only =
        count === 1 ? bots.find((bot) => bot.botId === event.scopeBotIds[0])?.name : undefined;
      if (only === undefined && count === 1) return i18n._(msg`Visible to one bot`);
      return only === undefined
        ? i18n._(msg({ message: `Visible to ${ph({ count })} bots` }))
        : i18n._(msg({ message: `Visible to ${ph({ bot: only })}` }));
    }
    case "invocation": {
      const mode = event.invocation === null ? "" : i18n._(INVOCATION_LABELS[event.invocation]);
      return i18n._(msg({ message: `How it’s used: ${ph({ mode })}` }));
    }
    case "locked":
      return event.locked === true ? i18n._(msg`Locked`) : i18n._(msg`Unlocked`);
    case "catalog_description":
      return i18n._(msg`Catalog description changed`);
  }
}
