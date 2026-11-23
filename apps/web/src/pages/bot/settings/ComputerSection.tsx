// 设置页「Computer」区（SIGLA-2206 / 2207，稿 `web-bot-settings` · Computer 区 + `computer / resetDialog` 调节项，规格 §9.5）：
// 所有者级、名下 bot 共用一台。状态（运行中 / 待机 / 还没有电脑 / 已停用）+ 重置（二次确认，文案说明产物保留）+ 最近一次重置
// （所有者级审计 `computer_reset` 就地渲染；规格里的 Bot 活动视图现无此视图，见票面偏差）。运营封禁（`computer_banned`）同样
// 就地渲染：状态 Turned off + 原因横幅 + 时间，重置置灰（设计稿 computer=banned）。
import { Trans, useLingui } from "@lingui/react/macro";
import { AlertTriangle } from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import { useBotComputer, useResetComputer } from "@sigla/execution-target";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import { SettingsRow } from "@sigla/uikit";
import { cn } from "@sigla/uikit/lib/utils";
import { confirm } from "@sigla/uikit/ui/alert-dialog";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";

import { computerStatusKey } from "@/platform/bot/desktop-nodes/computerStatusKey";

import { SettingsSection } from "./SettingsSection";

export function ComputerSection({
  session,
  demand,
}: {
  readonly session: BotOwnerSession;
  readonly demand: MarketDataDemand;
}) {
  const { t, i18n } = useLingui();
  const computer = useBotComputer(session, demand);
  const reset = useResetComputer(session);
  const view = computer.data;
  if (view === undefined || computer.isError) return null;

  // 状态徽标：已停用（运营封禁，警告色）/ 运行中（绿点）/ 待机（灰点，文件保留）/ 还没有电脑（灰字）。`starting` 已在服务端并入运行中。
  const statusKey = computerStatusKey(view);
  const banned = statusKey === "banned";
  const status = banned
    ? {
        label: t`Turned off`,
        description: t`Your bots can still chat and trade, but can’t run scripts.`,
        dot: "bg-warning",
        fg: "text-warning",
      }
    : statusKey === "none"
      ? {
          label: t`Not set up`,
          description: t`Starts the first time a bot needs it.`,
          dot: "bg-muted-foreground",
          fg: "",
        }
      : statusKey === "idle"
        ? {
            label: t`Idle`,
            description: t`Asleep with your files kept. Wakes up when a bot needs it.`,
            dot: "bg-muted-foreground",
            fg: "",
          }
        : {
            label: t`Running`,
            description: t`Awake and ready. It goes back to sleep a few minutes after the last script.`,
            dot: "bg-success",
            fg: "",
          };
  const lastResetAt =
    view.lastResetAt === null
      ? null
      : i18n.date(new Date(view.lastResetAt), { dateStyle: "medium", timeStyle: "short" });
  const bannedAt =
    view.bannedAt === null
      ? null
      : i18n.date(new Date(view.bannedAt), { dateStyle: "medium", timeStyle: "short" });
  const lastResetBy =
    view.lastResetBy === "mobile"
      ? t`mobile`
      : view.lastResetBy === "desktop"
        ? t`desktop`
        : t`web`;

  const resetComputer = async () => {
    if (reset.isPending) return;
    const ok = await confirm({
      title: t`Reset computer?`,
      description: t`This wipes everything on it: scripts, data and installed packages. Files your bots already shared in chat stay. If a bot is running something now, that step stops.`,
      confirmText: t`Reset computer`,
      confirmProps: { variant: "destructive" },
    });
    if (!ok) return;
    reset.mutate(undefined, {
      onSuccess: () => toast.success(t`Computer reset.`),
      onError: () => toast.error(t`Couldn’t reset the computer. Please try again.`),
    });
  };

  return (
    <SettingsSection title={t`Computer`} testId="bot-settings-computer">
      {banned && (
        <div
          role="status"
          data-testid="bot-settings-computer-banned"
          className="bg-warning/12 rounded-container flex gap-2.5 px-3 py-2.5"
        >
          <AlertTriangle
            className="text-warning mt-px size-4 shrink-0"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span className="text-label text-foreground flex flex-col gap-0.5">
            <span className="text-warning font-medium">
              {t`Computer is turned off for your account`}
            </span>
            {t`We turned it off after activity that broke our usage rules. Your files are kept. Contact support if you think this is a mistake.`}
          </span>
        </div>
      )}
      <SettingsRow label={t`Status`} description={status.description}>
        <span
          data-testid="bot-settings-computer-status"
          className={cn(
            "bg-fill-2 text-label inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 leading-4 font-medium",
            status.fg,
          )}
        >
          <span aria-hidden="true" className={cn("size-1.5 rounded-full", status.dot)} />
          {status.label}
        </span>
      </SettingsRow>
      <SettingsRow
        label={t`Reset computer`}
        description={t`Wipes its files and installed packages. Files your bots already shared in chat stay.`}
      >
        <Button
          type="button"
          variant="outline"
          size="small"
          data-testid="bot-settings-computer-reset"
          disabled={banned || view.status === "none" || reset.isPending}
          loading={reset.isPending}
          onClick={() => void resetComputer()}
        >
          {t`Reset…`}
        </Button>
      </SettingsRow>
      {bannedAt !== null ? (
        <p
          className="text-muted-foreground text-label"
          data-testid="bot-settings-computer-banned-at"
        >
          <Trans>Turned off {bannedAt}</Trans>
        </p>
      ) : (
        lastResetAt !== null && (
          <p
            className="text-muted-foreground text-label"
            data-testid="bot-settings-computer-last-reset"
          >
            <Trans>
              Last reset {lastResetAt} · from {lastResetBy}
            </Trans>
          </p>
        )
      )}
    </SettingsSection>
  );
}
