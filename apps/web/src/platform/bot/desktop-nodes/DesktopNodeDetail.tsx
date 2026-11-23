// 「执行端」区里一台电脑的二级详情（SIGLA-2245 / 2251 / 2264，规格 §10.1，ADR-0262 §3）：
// 远程只能收紧——开关只能关（打开只能在这台电脑上），信任只能关（打开只能在电脑上经加固确认窗），审批手机只能删，移除；
// 都二次确认。本机版（桌面壳里看这台电脑）共用同一骨架：开关两向、信任可请求打开、可加审批手机、多「View log…」。
// 后台命令三端都能停（SIGLA-2256）。改名三端都能做（SIGLA-2258，所有者内唯一）。
import { useState, type ReactNode } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronLeft, Laptop, ShieldCheck, Smartphone, Square, Terminal } from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import {
  useDisableDesktopNode,
  useRemoveDesktopNode,
  useRemoveDesktopNodeApprover,
  useRevokeDesktopNodeTrust,
  type DesktopNodeView,
} from "@sigla/execution-target";
import { desktopBackgroundDisplay } from "@sigla/execution-target/shell";
import { cn } from "@sigla/uikit";
import { confirm } from "@sigla/uikit/ui/alert-dialog";
import { Button } from "@sigla/uikit/ui/button";
import { submitToast } from "@sigla/uikit/ui/submit-toast";
import { Switch } from "@sigla/uikit/ui/switch";

import {
  useBackgroundStatusLine,
  useStopBackgroundCommand,
} from "@/platform/bot/thread/cards/backgroundCommandCopy";
import type { DesktopNodeShellStatus } from "@/platform/shell-adapter/shellAdapter";

import { connectionDotClass, connectionTone, useConnectionLabel } from "./connectionCopy";
import { ActivityRow } from "./DesktopNodeActivity";
import { RenameNodeDialog } from "./RenameNodeDialog";
import { useNodePresence } from "./useNodePresence";

/** 本机版详情要交给 main 的动作（远程版没有；桌面壳里才传）。 */
export interface LocalNodeControls {
  readonly status: DesktopNodeShellStatus;
  readonly onEnabled: (enabled: boolean) => void;
  readonly onRequestTrust: () => void;
  readonly onCloseTrust: () => void;
  readonly onAddPhone: () => void;
  readonly onRemovePhone: (approverId: string) => void;
}

export function DesktopNodeDetail({
  session,
  node,
  local,
  onBack,
}: {
  readonly session: BotOwnerSession;
  readonly node: DesktopNodeView;
  readonly local?: LocalNodeControls;
  readonly onBack: () => void;
}) {
  const { t, i18n } = useLingui();
  const presence = useNodePresence(node);
  const connectionLabel = useConnectionLabel();
  const disable = useDisableDesktopNode(session);
  const untrust = useRevokeDesktopNodeTrust(session);
  const remove = useRemoveDesktopNode(session);
  const removeApprover = useRemoveDesktopNodeApprover(session);
  const stop = useStopBackgroundCommand(session);
  const backgroundStatus = useBackgroundStatusLine();
  const { locale } = useParams({ from: "/$locale" });
  const [renaming, setRenaming] = useState(false);
  const [trustRequested, setTrustRequested] = useState(false);
  const busy =
    disable.isPending || untrust.isPending || remove.isPending || removeApprover.isPending;
  const name = node.name;
  const isLocal = local !== undefined;
  const enabled = local === undefined ? node.enabled : local.status.enabled;
  const trusted = local === undefined ? node.trusted : local.status.trusted;
  const approvers = local === undefined ? node.approvers : local.status.approvers;
  const localTone = local === undefined ? null : connectionTone(local.status.connection);

  const turnOff = async () => {
    if (busy) return;
    const ok = await confirm({
      title: i18n._(msg({ message: `Turn off “${ph({ name })}”?` })),
      description: t`Your bots stop using this computer right away. You can only turn it back on from the computer itself.`,
      confirmText: t`Turn off`,
      confirmProps: { variant: "destructive" },
    });
    if (!ok) return;
    await submitToast({
      loading: t`Turning off…`,
      run: () => disable.mutateAsync(node.nodeId),
      resolve: () => ({ tone: "success", message: t`Turned off.` }),
      resolveError: () => t`Couldn’t turn it off. Please try again.`,
    });
  };

  const turnOffTrust = async () => {
    if (busy) return;
    const ok = await confirm({
      title: i18n._(msg({ message: `Turn off trust on “${ph({ name })}”?` })),
      description: t`Bots will ask you before every action on this computer from now on. You can turn trust back on only from the computer itself.`,
      confirmText: t`Turn off trust`,
      confirmProps: { variant: "destructive" },
    });
    if (!ok) return;
    await submitToast({
      loading: t`Turning off trust…`,
      run: () => untrust.mutateAsync(node.nodeId),
      resolve: () => ({ tone: "success", message: t`Trust turned off.` }),
      resolveError: () =>
        t`Couldn’t turn it off. If the computer is offline, turn it off there instead.`,
    });
  };

  const removeNode = async () => {
    if (busy) return;
    const ok = await confirm({
      title: i18n._(msg({ message: `Remove “${ph({ name })}”?` })),
      description: isLocal
        ? t`Bots stop using this Mac and its approval phones are cleared. The activity log on this Mac is kept.`
        : t`Bots stop using it right away. Its activity log on that computer is kept.`,
      confirmText: t`Remove`,
      confirmProps: { variant: "destructive" },
    });
    if (!ok) return;
    const removed = await submitToast({
      loading: t`Removing…`,
      run: () => remove.mutateAsync(node.nodeId).then(() => true),
      resolve: () => ({ tone: "success", message: t`Computer removed.` }),
      resolveError: () => t`Couldn’t remove the computer. Please try again.`,
    });
    if (removed) onBack();
  };

  const removePhone = async (approverId: string, deviceName: string) => {
    if (busy) return;
    const ok = await confirm({
      title: i18n._(msg({ message: `Remove “${ph({ deviceName })}” as an approval phone?` })),
      description: t`It can no longer approve actions on this computer. To add it again, scan a new code on the computer.`,
      confirmText: t`Remove`,
      confirmProps: { variant: "destructive" },
    });
    if (!ok) return;
    if (local !== undefined) {
      local.onRemovePhone(approverId);
      return;
    }
    await submitToast({
      loading: t`Removing…`,
      run: () => removeApprover.mutateAsync({ nodeId: node.nodeId, approverId }),
      resolve: () => ({ tone: "success", message: t`Approval phone removed.` }),
      resolveError: () => t`Couldn’t remove the phone. Please try again.`,
    });
  };

  return (
    <div
      className="flex flex-col gap-4"
      data-testid="bot-settings-node-detail"
      data-local={isLocal}
    >
      <Button
        type="button"
        variant="ghost"
        size="small"
        onClick={onBack}
        data-testid="bot-settings-node-back"
        className="text-muted-foreground -ml-0.5 h-[26px] w-fit px-1.5"
        leftIcon={<ChevronLeft className="size-3.5" aria-hidden="true" />}
      >
        {t`Where bots run`}
      </Button>
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="bg-fill-2 rounded-container text-muted-foreground flex size-10 shrink-0 items-center justify-center"
        >
          <Laptop className="size-5" strokeWidth={1.5} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-title text-foreground flex min-w-0 items-center gap-2 font-semibold">
            <span className="truncate">{name}</span>
            {isLocal && (
              <span className="bg-fill-2 text-caption text-muted-foreground shrink-0 rounded-full px-1.5 font-medium">
                {t`This computer`}
              </span>
            )}
          </span>
          <span className="text-label text-muted-foreground flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 rounded-full",
                localTone === null
                  ? node.online
                    ? "bg-success"
                    : "bg-text-3"
                  : connectionDotClass(localTone),
              )}
            />
            {local === undefined ? presence.label : connectionLabel(local.status.connection)}
          </span>
        </span>
      </div>

      <DetailGroup>
        <DetailRow
          label={t`Name`}
          description={t`Your bots use this name to pick this computer, and every card from it shows it.`}
          testId="bot-settings-node-name"
        >
          <Button
            type="button"
            variant="outline"
            size="small"
            data-testid="bot-settings-node-rename"
            disabled={busy}
            onClick={() => setRenaming(true)}
          >
            {t`Rename…`}
          </Button>
        </DetailRow>
        <DetailRow
          label={t`Allow Bot to use this computer`}
          description={
            enabled
              ? isLocal
                ? t`Your bots can use this Mac. Turn it off any time.`
                : t`You can turn this off here. Turning it on only works on the computer itself.`
              : isLocal
                ? t`Off. Your bots can’t use this Mac until you turn it back on.`
                : t`Off. Turn it on from the computer itself.`
          }
        >
          <Switch
            size="md"
            data-testid="bot-settings-node-enabled"
            aria-label={t`Allow Bot to use this computer`}
            checked={enabled}
            // 远程只能关；本机两向（打开 / 关闭都是本机用户的显式动作）。
            disabled={(!isLocal && !enabled) || busy}
            onCheckedChange={(next) => {
              if (local !== undefined) local.onEnabled(next);
              else if (!next) void turnOff();
            }}
          />
        </DetailRow>
        <DetailRow
          label={t`Trust this computer`}
          description={
            trusted
              ? isLocal
                ? t`Bots act on it without asking first.`
                : t`Bots act on it without asking first. You can turn this off here; turning it on only works on the computer itself.`
              : isLocal
                ? t`Bots ask you here before every action. Turning it on opens a confirmation window on this computer.`
                : t`Bots ask you before every action on it.`
          }
        >
          <Switch
            size="md"
            data-testid="bot-settings-node-trust"
            aria-label={t`Trust this computer`}
            checked={trusted}
            // 远程未信任时整个开关不可点；本机未信任可请求打开（加固确认窗），开关关着时不可打开。
            disabled={(!isLocal && !trusted) || (isLocal && !enabled) || busy}
            onCheckedChange={(next) => {
              if (local === undefined) {
                if (!next) void turnOffTrust();
                return;
              }
              if (next) {
                setTrustRequested(true);
                local.onRequestTrust();
              } else {
                setTrustRequested(false);
                local.onCloseTrust();
              }
            }}
          />
        </DetailRow>
      </DetailGroup>
      {isLocal && trustRequested && !trusted && (
        <div
          role="status"
          data-testid="bot-settings-node-trust-requested"
          className="bg-fill-2 rounded-container text-label text-muted-foreground flex items-center gap-2 px-3 py-2"
        >
          <ShieldCheck className="size-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          <span className="flex-1">
            {t`Confirm in the window that just opened on this Mac. Use your mouse to click.`}
          </span>
        </div>
      )}

      <DetailGroup
        title={t`Approval phones`}
        testId="bot-settings-approvers"
        description={
          isLocal
            ? approvers.length === 0
              ? t`None yet. Add the Sigla app on your phone to approve actions when you’re away from this computer.`
              : t`These phones can approve actions when you’re away from this computer.`
            : approvers.length === 0
              ? t`None yet. Add a phone from the computer itself.`
              : t`These phones can approve actions on this computer. To add one, scan a code on the computer itself.`
        }
      >
        {approvers.map((approver) => (
          <div
            key={approver.approverId}
            className="flex items-center gap-3 px-3 py-2"
            data-testid="bot-settings-approver"
          >
            <Smartphone
              className="text-muted-foreground size-4 shrink-0"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <span className="text-body min-w-0 flex-1 truncate">{approver.deviceName}</span>
            <Button
              type="button"
              variant="ghost"
              size="small"
              disabled={busy}
              data-testid="bot-settings-approver-remove"
              aria-label={i18n._(msg({ message: `Remove ${approver.deviceName}` }))}
              onClick={() => void removePhone(approver.approverId, approver.deviceName)}
            >
              {t`Remove`}
            </Button>
          </div>
        ))}
        {approvers.length === 0 && !isLocal && (
          <div className="text-body text-muted-foreground px-3 py-2.5">{t`None yet`}</div>
        )}
        {isLocal && (
          <div className="flex items-center gap-3 px-3 py-2">
            <span className="text-label text-muted-foreground flex-1">
              {t`Scan a code with the Sigla app on your phone, then confirm on this Mac.`}
            </span>
            <Button
              type="button"
              variant="outline"
              size="small"
              data-testid="bot-settings-add-approval-phone"
              disabled={!enabled}
              onClick={() => local?.onAddPhone()}
            >
              {t`Add phone…`}
            </Button>
          </div>
        )}
      </DetailGroup>

      <DetailGroup
        title={t`Background commands`}
        description={t`Running and finished in the last 24 hours. Stopping ends the whole command.`}
        testId="bot-settings-background-commands"
      >
        {node.commands.length === 0 && (
          <div className="text-label text-muted-foreground px-3 py-2.5">
            {t`None in the last 24 hours. Bots can start long jobs here, like a coding agent, and report back when they finish.`}
          </div>
        )}
        {node.commands.map((command) => {
          const display = desktopBackgroundDisplay(command.startedAt, command);
          return (
            <div
              key={command.commandId}
              className="flex items-center gap-3 px-3 py-2"
              data-testid="bot-settings-background-command"
              data-phase={display.phase}
            >
              <Terminal
                className={cn(
                  "size-4 shrink-0",
                  display.phase === "running" ? "text-foreground" : "text-muted-foreground",
                )}
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span
                  className="text-label text-foreground truncate font-mono"
                  title={command.summary}
                >
                  {command.summary}
                </span>
                <span className="text-caption text-muted-foreground">
                  {backgroundStatus(display)}
                </span>
              </span>
              {display.phase === "running" && (
                <Button
                  type="button"
                  variant="outline"
                  size="small"
                  data-testid="bot-settings-background-stop"
                  disabled={stop.pending}
                  leftIcon={<Square className="size-3" aria-hidden="true" />}
                  onClick={() => stop.run(node.nodeId, command.commandId)}
                >
                  {t`Stop`}
                </Button>
              )}
            </div>
          );
        })}
      </DetailGroup>

      <DetailGroup
        title={t`Recent activity`}
        description={t`Who connected, turned things off or changed trust on this computer.`}
        testId="bot-settings-node-activity"
      >
        {node.activity.length === 0 && (
          <div className="text-label text-muted-foreground px-3 py-2.5">{t`No activity yet.`}</div>
        )}
        {node.activity.map((event) => (
          <ActivityRow key={`${event.stage}:${event.at}`} event={event} />
        ))}
        {isLocal && (
          <div className="flex items-center gap-3 px-3 py-2">
            <span className="text-label text-muted-foreground flex-1">
              {t`Every action bots took here is logged on this Mac only.`}
            </span>
            <Button asChild variant="outline" size="small" data-testid="bot-settings-node-view-log">
              <Link to="/$locale/bot/activity-log" params={{ locale }}>
                {t`View log…`}
              </Link>
            </Button>
          </div>
        )}
      </DetailGroup>

      <DetailGroup>
        <DetailRow
          label={t`Remove this computer`}
          description={
            isLocal
              ? t`Bots stop using this Mac and its approval phones are cleared. The activity log on this Mac is kept.`
              : t`Bots stop using it right away. Its activity log on that computer is kept.`
          }
        >
          <Button
            type="button"
            variant="destructive"
            size="small"
            data-testid="bot-settings-node-remove"
            disabled={busy}
            loading={remove.isPending}
            onClick={() => void removeNode()}
          >
            {t`Remove…`}
          </Button>
        </DetailRow>
      </DetailGroup>

      <RenameNodeDialog session={session} node={node} open={renaming} onOpenChange={setRenaming} />
    </div>
  );
}

/** 详情里的分组：小标题 + 一张卡（与 mobile 同构，稿 `web-bot-execution`）。 */
function DetailGroup({
  title,
  description,
  testId,
  children,
}: {
  readonly title?: string;
  readonly description?: string;
  readonly testId?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      {title !== undefined && (
        <span className="text-label text-muted-foreground font-medium">{title}</span>
      )}
      <div className="rounded-container bg-card ring-border divide-hair flex flex-col divide-y overflow-hidden ring-1">
        {children}
      </div>
      {description !== undefined && (
        <span className="text-label text-muted-foreground">{description}</span>
      )}
    </div>
  );
}

/** 一行：左标签 + 说明，右侧控件。 */
function DetailRow({
  label,
  description,
  testId,
  children,
}: {
  readonly label: string;
  readonly description?: string;
  readonly testId?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 px-3 py-2.5" data-testid={testId}>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-body text-foreground font-medium">{label}</span>
        {description !== undefined && (
          <span className="text-label text-muted-foreground">{description}</span>
        )}
      </span>
      {children}
    </div>
  );
}
