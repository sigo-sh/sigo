// 设置页「Profile」区（SIGLA-1815 → SIGLA-2023，稿 `web-bot-settings` / `web-bot-settings-profile-full`）：所有者级、全部 bot 共享的画像。
// 平铺、新的在上；标签 `Auto`（bot 按你的原话自动存）/ `Confirmed`（你在确认卡上点过）/ `You`（手写或改写过）；bot 写的带
// 「See message」跳回原话（点击时交给线程定位，原话已搬进冷归档也会往前翻到它）。额度只给「已用 %」（不露条数与 token）；写满时提示并禁用添加，bot 仍可替换。
// 行内编辑、删除二次确认（删除不动过往对话与摘要，要抹掉得删全部 Bot 数据）。增删改只经 `@sigla/bot` 的 profile hooks。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Pencil, Plus, Trash2 } from "lucide-react";

import {
  useBotProfile,
  useDeleteProfileEntry,
  type BotOwnerSession,
  type ProfileEntryView,
} from "@sigla/bot";
import {
  profileEntriesNewestFirst,
  profileEntrySourceMessage,
  profileIsFull,
  profileUsedPercent,
  requestMessageFocus,
} from "@sigla/bot/shell";
import { deviceTimeZone, relativeDay } from "@sigla/routines/shell";
import { formatChartDate, formatClockTime, type MarketDataDemand } from "@sigla/shared-kernel";
import { cn, SettingsGroup, SettingsSection } from "@sigla/uikit";
import { confirm } from "@sigla/uikit/ui/alert-dialog";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { toast } from "@sigla/uikit/ui/sonner";

import { ProfileEntryEditor } from "./ProfileEntryEditor";
import { useProfileFailureMessage } from "./profileFailureMessage";

type Editing =
  | { readonly kind: "closed" }
  | { readonly kind: "add" }
  | { readonly kind: "edit"; readonly entryId: string };

export function ProfileSection({
  session,
  demand,
}: {
  readonly session: BotOwnerSession;
  readonly demand: MarketDataDemand;
}) {
  const { t, i18n } = useLingui();
  const profile = useBotProfile(session, demand);
  const remove = useDeleteProfileEntry(session);
  const failureMessage = useProfileFailureMessage();
  const [editing, setEditing] = useState<Editing>({ kind: "closed" });
  const snapshot = profile.data;
  const full = snapshot !== undefined && profileIsFull(snapshot);
  const usedPercent = snapshot === undefined ? 0 : profileUsedPercent(snapshot);
  const entries = snapshot === undefined ? undefined : profileEntriesNewestFirst(snapshot.entries);

  const askRemove = async (entry: ProfileEntryView) => {
    const ok = await confirm({
      title: t`Remove from profile?`,
      description: t`Your bots will stop reading this from your profile. Past conversations and their summaries aren’t changed, so a bot could still come across it there. To erase those too, use Delete all Bot data below.`,
      confirmText: t`Remove`,
      cancelText: t`Cancel`,
      confirmProps: { variant: "destructive" },
    });
    if (!ok) return;
    remove.mutate(entry.entryId, { onError: (error) => toast.error(failureMessage(error)) });
  };

  return (
    <SettingsSection
      // 页内锚点：聊天里的 `View in Profile` / `Review`、检查栏的 Profile 行落到这里（`#profile`）
      id="profile"
      className="scroll-mt-20"
      title={t`Profile`}
      description={
        snapshot === undefined
          ? undefined
          : i18n._(msg({ message: `${ph({ usedPercent })}% of space used` }))
      }
      data-testid="bot-settings-profile"
    >
      {profile.isError ? (
        <div className="text-body-lg flex items-center justify-between gap-3" role="alert">
          <span className="text-muted-foreground">
            {t`Couldn’t reach Bot. Check your connection and try again.`}
          </span>
          <Button variant="secondary" onClick={() => void profile.refetch()}>
            {t`Retry`}
          </Button>
        </div>
      ) : entries === undefined ? (
        <Skeleton className="h-16 w-full" />
      ) : (
        <>
          {full && (
            <div
              role="status"
              data-testid="bot-profile-full"
              className="bg-warning/12 rounded-container flex flex-col gap-0.5 px-3 py-2.5"
            >
              <span className="text-body text-warning font-medium">{t`Your profile is full`}</span>
              <span className="text-label text-muted-foreground">
                {t`Bots can’t remember anything new until you remove something. They can still update what’s here.`}
              </span>
            </div>
          )}
          <span className="bg-fill-2 h-1.5 rounded-full" data-testid="bot-profile-used">
            <span
              className={cn("block h-full rounded-full", full ? "bg-warning" : "bg-foreground")}
              style={{ width: `${usedPercent}%` }}
            />
          </span>
          {(entries.length > 0 || editing.kind === "add") && (
            <SettingsGroup>
              {entries.map((entry) =>
                editing.kind === "edit" && editing.entryId === entry.entryId ? (
                  <div key={entry.entryId} className="p-3">
                    <ProfileEntryEditor
                      session={session}
                      entry={entry}
                      onClose={() => setEditing({ kind: "closed" })}
                    />
                  </div>
                ) : (
                  <ProfileEntryRow
                    key={entry.entryId}
                    entry={entry}
                    removing={remove.isPending && remove.variables === entry.entryId}
                    onEdit={() => setEditing({ kind: "edit", entryId: entry.entryId })}
                    onRemove={() => void askRemove(entry)}
                  />
                ),
              )}
              {editing.kind === "add" && (
                <div className="p-3">
                  <ProfileEntryEditor
                    session={session}
                    onClose={() => setEditing({ kind: "closed" })}
                  />
                </div>
              )}
            </SettingsGroup>
          )}
          {entries.length === 0 && editing.kind !== "add" && (
            <p className="text-muted-foreground text-body-lg" data-testid="bot-profile-empty">
              {t`Nothing here yet. Tell a bot about your preferences, or add them yourself.`}
            </p>
          )}
          {editing.kind !== "add" && (
            <Button
              variant="ghost"
              size="small"
              leftIcon={<Plus />}
              data-testid="bot-profile-add"
              disabled={full}
              onClick={() => setEditing({ kind: "add" })}
              className="text-muted-foreground self-start"
            >
              {t`Add to profile`}
            </Button>
          )}
          <p className="text-muted-foreground text-label">
            {t`All your bots read this when they reply. They save what you tell them directly and ask first about anything else. This guides your bots but doesn’t block orders. For a hard stop, set a trading limit.`}
          </p>
        </>
      )}
    </SettingsSection>
  );
}

function ProfileEntryRow({
  entry,
  removing,
  onEdit,
  onRemove,
}: {
  readonly entry: ProfileEntryView;
  readonly removing: boolean;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const [now] = useState(Date.now);
  const when = useEntryTime(entry.updatedAt, now);
  const tag =
    entry.source === "bot_auto"
      ? t({ message: "Auto", context: "bot-profile-source" })
      : entry.source === "bot_confirmed"
        ? t({ message: "Confirmed", context: "bot-profile-source" })
        : t({ message: "You", context: "bot-profile-source" });
  const meta =
    entry.source === "user"
      ? i18n._(msg({ message: `Added by you · ${ph({ when })}` }))
      : `${entry.sourceBotName ?? t`A deleted bot`} · ${when}`;
  // 跳回原话：bot 写的、那个 bot 还在、记得是哪条消息
  const jump = profileEntrySourceMessage(entry);

  return (
    <div
      data-testid={`bot-profile-entry-${entry.entryId}`}
      className="flex items-center gap-2.5 px-3 py-2.5"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-body break-words">{entry.body}</span>
        <span className="text-label text-muted-foreground flex flex-wrap items-center gap-1.5">
          <span
            data-testid="bot-profile-entry-tag"
            className={cn(
              "text-caption rounded-full px-1.5",
              entry.source === "bot_auto" ? "bg-info/14 text-info" : "bg-fill-2",
            )}
          >
            {tag}
          </span>
          {meta}
          {jump !== null && (
            <Link
              to="/$locale/bot/$botId"
              params={{ locale, botId: jump.botId }}
              onClick={() => requestMessageFocus(jump)}
              className="text-foreground hover:opacity-80"
              data-testid="bot-profile-see-message"
            >
              {t`See message`}
            </Link>
          )}
        </span>
      </span>
      <Button variant="ghost" size="small" iconOnly aria-label={t`Edit entry`} onClick={onEdit}>
        <Pencil />
      </Button>
      <Button
        variant="ghost"
        size="small"
        iconOnly
        aria-label={t`Remove from profile`}
        loading={removing}
        onClick={onRemove}
        data-testid="bot-profile-remove"
      >
        <Trash2 />
      </Button>
    </div>
  );
}

/** 条目时间：今天 → 「Today 10:14」，其余 → 「Nov 3」（设备时区）。 */
function useEntryTime(iso: string, now: number): string {
  const { i18n } = useLingui();
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  if (relativeDay(at, now, deviceTimeZone()).kind === "today") {
    const time = formatClockTime(at, i18n.locale);
    return i18n._(msg({ message: `Today ${ph({ time })}` }));
  }
  return formatChartDate(at, i18n.locale, { withTime: false });
}
