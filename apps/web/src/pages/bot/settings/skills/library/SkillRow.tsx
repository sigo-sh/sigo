// 库页的一行所有者 skill（SIGLA-2480）：名字 + 徽章（停用 / 未验证 / 仅点名 / 锁定）+ 版本 · 可见范围 · 最近使用 + 启用开关；点进详情。
// 不可信且没有目录描述的 skill 不能直接开（ADR-0307 §5.3）：开关改为去详情页写目录描述。
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useNavigate, useParams } from "@tanstack/react-router";

import type { BotOwnerSession, BotView } from "@sigla/bot";
import { useSetBotSkillState, type SkillSummary } from "@sigla/skills";
import { skillDisplayLabel, skillNeedsCatalogDescription } from "@sigla/skills/shell";
import { Badge } from "@sigla/uikit/ui/badge";
import { Switch } from "@sigla/uikit/ui/switch";

/** 可见范围摘要：全部 bot / 一个 bot 的名字 / N 个 bot / 没有 bot（删 bot 后变空）。 */
function useScopeSummary(): (skill: SkillSummary, bots: readonly BotView[]) => string {
  const { t, i18n } = useLingui();
  return (skill, bots) => {
    const { scope } = skill;
    if (scope.mode === "all_bots") return t`All bots`;
    const count = scope.botIds.length;
    if (count === 0) return t`No bots`;
    if (count === 1) {
      const only = bots.find((bot) => bot.botId === scope.botIds[0]);
      if (only !== undefined) return only.name;
    }
    return i18n._(msg({ message: `${ph({ count })} bots` }));
  };
}

export function SkillRow({
  session,
  skill,
  bots,
}: {
  readonly session: BotOwnerSession;
  readonly skill: SkillSummary;
  readonly bots: readonly BotView[];
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const setState = useSetBotSkillState(session);
  const scopeSummary = useScopeSummary();
  // 不可信 skill 没有所有者亲写的目录描述不能启用（ADR-0307 §5.3）：开关改为去详情页写目录描述
  const needsCatalogDescription = skillNeedsCatalogDescription(skill);
  const label = skillDisplayLabel(skill);
  const lastUsedAt =
    skill.lastLoadedAt === null ? null : i18n.date(skill.lastLoadedAt, { dateStyle: "medium" });
  return (
    <div
      className="flex items-center justify-between gap-3 px-4 py-3"
      data-testid={`bot-skill-row-${skill.name}`}
    >
      <Link
        to="/$locale/bot/skills/$skillId"
        params={{ locale, skillId: skill.skillId }}
        className="flex min-w-0 flex-col gap-0.5"
      >
        <span className="text-body flex items-center gap-2 font-medium">
          <span className="truncate">{label}</span>
          {!skill.enabled && <Badge variant="secondary">{t`Disabled`}</Badge>}
          {skill.trust === "untrusted" && (
            <Badge
              variant="secondary"
              color="orange"
              data-testid={`bot-skill-unverified-${skill.name}`}
            >
              {t`Unverified`}
            </Badge>
          )}
          {skill.invocation === "owner_only" && (
            <Badge variant="secondary">{t`Only when you ask`}</Badge>
          )}
          {skill.locked && <Badge variant="secondary">{t`Locked`}</Badge>}
        </span>
        <span className="text-muted-foreground text-label truncate">
          {`${skill.name} · v${String(skill.currentVersion)} · ${scopeSummary(skill, bots)} · `}
          {lastUsedAt === null ? (
            <Trans>Not used yet</Trans>
          ) : (
            <Trans>Last used {lastUsedAt}</Trans>
          )}
        </span>
      </Link>
      <Switch
        size="md"
        data-testid={`bot-skill-enabled-${skill.name}`}
        aria-label={label}
        checked={skill.enabled}
        disabled={setState.isPending}
        onCheckedChange={(enabled) =>
          enabled && needsCatalogDescription
            ? void navigate({
                to: "/$locale/bot/skills/$skillId",
                params: { locale, skillId: skill.skillId },
              })
            : setState.mutate({ skillId: skill.skillId, patch: { enabled } })
        }
      />
    </div>
  );
}
