// 库页的官方 skill（SIGLA-2494，ADR-0307 §10 / §11）：库里的官方引用条目一组（Official 徽章、启用开关、点进详情），与「官方目录」对话框——
// 列在架官方 skill：本地化标题 + 一句话说明，按钮 Add / Added / Name in use（因重名未添加，附「Rename yours」跳到撞名那条）。视觉以设计稿票为准。
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import type { BotOwnerSession } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND, type MarketDataDemand } from "@sigla/shared-kernel";
import {
  useAddOfficialSkill,
  useBotOfficialCatalog,
  useBotOfficialSkills,
  useSetOfficialSkillState,
  type OfficialCatalogItem,
  type OfficialSkillEntry,
  type SkillLibraryFilter,
} from "@sigla/skills";
import { BotSkillError, skillMatchesLibraryFilter, skillVisibleToBot } from "@sigla/skills/shell";
import { SettingsGroup, SettingsSection } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { toast } from "@sigla/uikit/ui/sonner";
import { Switch } from "@sigla/uikit/ui/switch";

import { officialSkillCopyOf } from "@/platform/bot/officialSkillCopy";

import { skillFailureText } from "./skillEditorCopy";

const DEMAND: MarketDataDemand = ACTIVE_MARKET_DATA_DEMAND;

/** 官方 key → 本地化标题（本端不认识的 key 退回 key）。 */
function useOfficialTitle(): (key: string) => string {
  const { i18n } = useLingui();
  return (key) => {
    const copy = officialSkillCopyOf(key);
    return copy === null ? key : i18n._(copy.title);
  };
}

/** 库里的官方条目一组；`botFilter` 同库页 `?bot=`。空则整组不出。 */
export function OfficialSkillsSection({
  session,
  botFilter,
  filter,
  nowMs,
}: {
  readonly session: BotOwnerSession;
  readonly botFilter: string | undefined;
  /** 库页状态筛选（与所有者 skill 同一份口径）。 */
  readonly filter: SkillLibraryFilter;
  readonly nowMs: number;
}) {
  const { t } = useLingui();
  const official = useBotOfficialSkills(session, DEMAND).data ?? [];
  const listed = official.filter(
    (entry) =>
      (botFilter === undefined || skillVisibleToBot(entry, botFilter)) &&
      skillMatchesLibraryFilter(entry, filter, nowMs),
  );
  if (listed.length === 0) return null;
  return (
    <SettingsSection title={t`Official skills`} data-testid="bot-skills-official">
      <SettingsGroup>
        {listed.map((entry) => (
          <OfficialSkillRow key={entry.key} session={session} entry={entry} />
        ))}
      </SettingsGroup>
    </SettingsSection>
  );
}

function OfficialSkillRow({
  session,
  entry,
}: {
  readonly session: BotOwnerSession;
  readonly entry: OfficialSkillEntry;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const setState = useSetOfficialSkillState(session);
  const title = useOfficialTitle()(entry.key);
  const lastUsedAt =
    entry.lastLoadedAt === null ? null : i18n.date(entry.lastLoadedAt, { dateStyle: "medium" });
  const version = String(entry.latestVersion);
  return (
    <div
      className="flex items-center justify-between gap-3 px-4 py-3"
      data-testid={`bot-official-skill-row-${entry.key}`}
    >
      <Link
        to="/$locale/bot/skills/$skillId"
        params={{ locale, skillId: entry.skillId }}
        className="flex min-w-0 flex-col gap-0.5"
      >
        <span className="text-body flex items-center gap-2 font-medium">
          <span className="truncate">{title}</span>
          <Badge variant="secondary">{t`Official`}</Badge>
          {entry.retired ? (
            <Badge variant="secondary" color="orange">
              {t`Retired`}
            </Badge>
          ) : (
            !entry.enabled && <Badge variant="secondary">{t`Disabled`}</Badge>
          )}
          {entry.invocation === "owner_only" && (
            <Badge variant="secondary">{t`Only when you ask`}</Badge>
          )}
        </span>
        <span className="text-muted-foreground text-label truncate">
          {`${entry.key} · v${version} · `}
          {lastUsedAt === null ? (
            <Trans>Not used yet</Trans>
          ) : (
            <Trans>Last used {lastUsedAt}</Trans>
          )}
        </span>
      </Link>
      {!entry.retired && (
        <Switch
          size="md"
          data-testid={`bot-official-skill-enabled-${entry.key}`}
          aria-label={title}
          checked={entry.enabled}
          disabled={setState.isPending}
          onCheckedChange={(enabled) =>
            setState.mutate(
              { key: entry.key, patch: { enabled } },
              {
                onError: () => toast.error(t`Couldn’t save. Check your connection and try again.`),
              },
            )
          }
        />
      )}
    </div>
  );
}

/** 官方目录对话框：在架官方 skill 的 Add / Added / Name in use。 */
export function OfficialCatalogDialog({
  session,
  open,
  onOpenChange,
}: {
  readonly session: BotOwnerSession;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t } = useLingui();
  const catalog = useBotOfficialCatalog(session, DEMAND).data ?? [];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="bot-official-catalog">
        <DialogHeader>
          <DialogTitle>{t`Official skills`}</DialogTitle>
          <DialogDescription>
            {t`Methods written by Sigla. They stay up to date, and you can copy one to your skills to change it.`}
          </DialogDescription>
        </DialogHeader>
        <SettingsGroup>
          {catalog.map((item) => (
            <OfficialCatalogRow
              key={item.key}
              session={session}
              item={item}
              onNavigate={() => onOpenChange(false)}
            />
          ))}
        </SettingsGroup>
      </DialogContent>
    </Dialog>
  );
}

function OfficialCatalogRow({
  session,
  item,
  onNavigate,
}: {
  readonly session: BotOwnerSession;
  readonly item: OfficialCatalogItem;
  readonly onNavigate: () => void;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const add = useAddOfficialSkill(session);
  const copy = officialSkillCopyOf(item.key);
  const { status } = item;
  return (
    <div
      className="flex items-center justify-between gap-3 px-4 py-3"
      data-testid={`bot-official-catalog-${item.key}`}
    >
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-body font-medium">
          {copy === null ? item.key : i18n._(copy.title)}
        </span>
        {copy !== null && (
          <span className="text-muted-foreground text-label">{i18n._(copy.summary)}</span>
        )}
        {status.kind === "name_in_use" && (
          <span className="text-warning text-label">
            {t`Not added: one of your skills already uses this name.`}{" "}
            <Link
              to="/$locale/bot/skills/$skillId/edit"
              params={{ locale, skillId: status.skillId }}
              className="underline"
              onClick={onNavigate}
              data-testid={`bot-official-catalog-rename-${item.key}`}
            >
              {t`Rename yours`}
            </Link>
          </span>
        )}
      </span>
      {status.kind === "added" ? (
        <Button
          variant="ghost"
          size="small"
          disabled
          data-testid={`bot-official-catalog-added-${item.key}`}
        >
          {t`Added`}
        </Button>
      ) : (
        <Button
          variant="secondary"
          size="small"
          disabled={status.kind === "name_in_use"}
          loading={add.isPending && add.variables === item.key}
          data-testid={`bot-official-catalog-add-${item.key}`}
          onClick={() =>
            add.mutate(item.key, {
              onError: (error) =>
                toast.error(skillFailureText(i18n, error instanceof BotSkillError ? error : null)),
            })
          }
        >
          {status.kind === "name_in_use" ? t`Name in use` : t`Add`}
        </Button>
      )}
    </div>
  );
}
