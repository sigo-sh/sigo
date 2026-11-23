// 设置页「Danger zone」（SIGLA-1815）：「Pause all bots」开关（开 = 停用、关 = 恢复）+「删除全部 Bot 数据」（二次确认）。
// 状态以 `/me` 为准（`useBotAccess`，与 Bot 页同一份）；写动作成功后 hook 自己重拉。
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";

import {
  useBotAccess,
  useDeleteBotData,
  useResumeBotOwner,
  useStopBotOwner,
  type BotOwnerSession,
} from "@sigla/bot";
import { BotOwnerError } from "@sigla/bot/shell";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import { confirm } from "@sigla/uikit/ui/alert-dialog";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";
import { Switch } from "@sigla/uikit/ui/switch";

import { SettingsSection } from "./SettingsSection";

export function OwnerSection({
  session,
  demand,
}: {
  readonly session: BotOwnerSession;
  readonly demand: MarketDataDemand;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const access = useBotAccess(session, demand);
  const stop = useStopBotOwner(session);
  const resume = useResumeBotOwner(session);
  const remove = useDeleteBotData(session);
  if (access === undefined || access === "error" || access.status !== "ok") return null;

  const paused = access.ownerStatus !== "active";
  const purgeDate =
    access.purgeAt === null ? null : i18n.date(new Date(access.purgeAt), { dateStyle: "medium" });
  const status = !paused
    ? t`Paused bots don’t check, run routines or send notifications.`
    : access.ownerStatus === "stopped"
      ? t`Stopped: no checks, routines, web searches or notifications. Chat still works.`
      : t`Asleep because Sigla hasn’t been opened for a while. Opening Bot wakes it up.`;
  const busy = stop.isPending || resume.isPending;
  const limit =
    resume.error instanceof BotOwnerError && resume.error.failure === "active_routine_limit"
      ? resume.error.mustDisable
      : null;
  const failed = (stop.error ?? resume.error) != null && limit === null;

  const deleteAll = async () => {
    if (remove.isPending) return;
    const ok = await confirm({
      title: t`Delete all Bot data?`,
      description: t`All your bots, their conversations and routines, your profile and your API keys are deleted from the cloud right away. This can’t be undone.`,
      confirmText: t`Delete everything`,
      cancelText: t`Cancel`,
      confirmProps: { variant: "destructive" },
    });
    if (!ok) return;
    remove.mutate(undefined, {
      onSuccess: () => {
        toast.success(t`All Bot data deleted.`);
        void navigate({ to: "/$locale/bot", params: { locale } });
      },
      onError: () =>
        toast.error(t`Couldn’t delete your Bot data. Check your connection and try again.`),
    });
  };

  return (
    <SettingsSection title={t`Danger zone`} testId="bot-settings-owner">
      <div className="flex items-start justify-between gap-4">
        <span className="flex flex-col gap-0.5">
          <span className="text-body-lg font-medium">{t`Pause all bots`}</span>
          <span
            className="text-muted-foreground text-label"
            data-testid="bot-settings-pause-status"
          >
            {status}
          </span>
        </span>
        <Switch
          size="md"
          data-testid="bot-settings-pause-toggle"
          aria-label={t`Pause all bots`}
          checked={paused}
          disabled={busy}
          onCheckedChange={(next) => (next ? stop.mutate() : resume.mutate())}
        />
      </div>
      {purgeDate !== null && (
        <p className="text-warning text-label" data-testid="bot-settings-purge-notice">
          <Trans>If Bot stays off, all its data is deleted on {purgeDate}.</Trans>
        </p>
      )}
      {limit !== null && (
        <p
          className="text-destructive text-body-lg"
          role="alert"
          data-testid="bot-settings-resume-limit"
        >
          <Plural
            value={limit}
            one="Too many routines are on. Turn off # routine, then turn Bot back on."
            other="Too many routines are on. Turn off # routines, then turn Bot back on."
          />
        </p>
      )}
      {failed && (
        <p className="text-destructive text-body-lg" role="alert">
          {t`Couldn’t reach Bot. Check your connection and try again.`}
        </p>
      )}
      <div className="border-border flex items-start justify-between gap-4 border-t pt-4">
        <span className="flex flex-col gap-0.5">
          <span className="text-body-lg font-medium">{t`Delete all Bot data`}</span>
          <span className="text-muted-foreground text-label">
            {t`Deletes bots, conversations, routines, profile and API keys. This can’t be undone.`}
          </span>
        </span>
        <Button
          variant="destructive"
          data-testid="bot-settings-delete-data"
          loading={remove.isPending}
          onClick={() => void deleteAll()}
        >
          {t`Delete…`}
        </Button>
      </div>
    </SettingsSection>
  );
}
