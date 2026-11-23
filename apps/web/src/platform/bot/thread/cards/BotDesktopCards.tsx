// 桌面节点线程卡（SIGLA-2246，规格 `docs/bot/desktop-node.md` §4.3 / §7 / §10.6；读模型在 `@sigla/bot` 的
// `desktopCardsOf`，这里只格式化）：
// - 网页卡：bot 读了哪一页（标题 + 站点），不带正文（正文在模型上下文里，且恒为污染）；
// - 文件卡（SIGLA-2254）：列 / 读 / 写了哪个路径；写卡给大小与新建 / 覆盖，不带内容；
// - 动作确认状态卡 6 态：等待确认 / 已允许（由哪端）/ 已拒绝 / 超时 / 你不在电脑前 / 已信任自动执行；**卡上不放批准按钮**
//  （手机的批准入口是推送与批准卡，不在这里）；
// - 出卡类错误码的固定文案卡：只给「打开执行端设置」一个导航动作，不给任何放宽按钮；
// - 后台命令卡（SIGLA-2256）：运行中 / 已结束 / 已停止，实时状态读 DO 镜像（`GET /desktop-nodes`），卡上只给「停止」。
// 卡头「在 <电脑名> 上」由 `BotExecutionTargetLabel` 统一渲染（SIGLA-2244）。
import type { ReactNode } from "react";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import {
  AlertCircle,
  Ban,
  Check,
  Cloud,
  FileEdit,
  FileText,
  FolderOpen,
  Globe,
  Inbox,
  Loader2,
  Lock,
  ShieldCheck,
  ShieldOff,
  Square,
  Terminal,
  TimerOff,
  WifiOff,
} from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import {
  useBotDesktopNodes,
  type DesktopBackgroundCard,
  type DesktopBrowserCard,
  type DesktopCommandCard,
  type DesktopConfirmationCard,
  type DesktopErrorCardView,
  type DesktopErrorCode,
  type DesktopFileCard,
  type DesktopThreadCard,
} from "@sigla/execution-target";
import { desktopBackgroundDisplay, desktopCommandExecView } from "@sigla/execution-target/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { useBackgroundStatusLine, useStopBackgroundCommand } from "./backgroundCommandCopy";
import { BotComputerExecCard } from "./BotComputerExecCard";
import { BotExecutionTargetLabel } from "./BotExecutionTargetLabel";

export function BotDesktopThreadCard({
  card,
  session,
  showTargetLabel = true,
  onOpenComputers,
}: {
  readonly card: DesktopThreadCard;
  /** 后台命令卡要读镜像、发停止；没有会话（预览等）就只显示启动时的那部分。 */
  readonly session?: BotOwnerSession | null;
  /** 一次工具调用只出一行「On <名字>」（SIGLA-2264）：确认卡与结果卡共用第一张卡的标签。 */
  readonly showTargetLabel?: boolean;
  /** 侧栏窄列：错误卡的导航就地压栈；不传 = 去 Bot 设置。 */
  readonly onOpenComputers?: () => void;
}) {
  switch (card.kind) {
    case "browser":
      return (
        <CardShell
          target={card.card.executionTarget}
          showTargetLabel={showTargetLabel}
          onOpenComputers={onOpenComputers}
        >
          <BotDesktopBrowserCard card={card.card} />
        </CardShell>
      );
    case "file":
      return (
        <CardShell
          target={card.card.executionTarget}
          showTargetLabel={showTargetLabel}
          onOpenComputers={onOpenComputers}
        >
          <BotDesktopFileCard card={card.card} />
        </CardShell>
      );
    case "command":
      return (
        <BotDesktopCommandCard
          card={card.card}
          output={card.output}
          toolCallId={card.toolCallId}
          showTargetLabel={showTargetLabel}
          onOpenComputers={onOpenComputers}
        />
      );
    case "confirmation":
      return (
        <CardShell
          target={card.card.executionTarget}
          showTargetLabel={showTargetLabel}
          onOpenComputers={onOpenComputers}
        >
          <BotDesktopConfirmationCard card={card.card} />
        </CardShell>
      );
    case "background":
      return (
        <CardShell
          target={card.card.executionTarget}
          showTargetLabel={showTargetLabel}
          onOpenComputers={onOpenComputers}
        >
          <BotDesktopBackgroundCard card={card.card} session={session ?? null} />
        </CardShell>
      );
    case "error":
      return (
        <BotDesktopErrorCard
          card={card}
          {...(onOpenComputers === undefined ? {} : { onOpenComputers })}
        />
      );
  }
}

function CardShell({
  target,
  showTargetLabel,
  onOpenComputers,
  children,
}: {
  readonly target: DesktopBrowserCard["executionTarget"];
  readonly showTargetLabel: boolean;
  readonly onOpenComputers?: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {showTargetLabel && <BotExecutionTargetLabel target={target} onOpen={onOpenComputers} />}
      {children}
    </div>
  );
}

/** 网页卡：标题（过长省略）+ 站点。标题为空时回落到站点。 */
export function BotDesktopBrowserCard({ card }: { readonly card: DesktopBrowserCard }) {
  const { t } = useLingui();
  const site = siteOf(card.url);
  const title = card.title.trim() === "" ? site : card.title;
  return (
    <div
      data-testid="bot-desktop-browser"
      className="rounded-container ring-border flex items-start gap-2.5 px-3 py-2.5 ring-1"
    >
      <Globe className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-body line-clamp-1 font-medium" title={card.title || site}>
          {title}
        </span>
        <span className="text-caption text-text-3 truncate" title={card.url}>
          {site}
        </span>
      </span>
      <span className="text-text-3 text-caption shrink-0">{t`Read`}</span>
    </div>
  );
}

/** 文件卡：文件名 / 目录 + 完整路径 + 一行摘要（条数 / 行范围 / 写入大小与新建或覆盖 / 复制到云电脑）。不显示内容。 */
export function BotDesktopFileCard({ card }: { readonly card: DesktopFileCard }) {
  const { t } = useLingui();
  const Icon =
    card.op === "list"
      ? FolderOpen
      : card.op === "read"
        ? FileText
        : card.op === "copy"
          ? Cloud
          : FileEdit;
  const verb =
    card.op === "list"
      ? t`Listed`
      : card.op === "read"
        ? t`Read`
        : card.op === "copy"
          ? t`Copied`
          : t`Wrote`;
  return (
    <div
      data-testid="bot-desktop-file"
      data-op={card.op}
      className="rounded-container ring-border flex items-start gap-2.5 px-3 py-2.5 ring-1"
    >
      <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-body line-clamp-1 font-medium" title={card.path}>
          {baseNameOf(card.path)}
        </span>
        <span className="text-caption text-text-3 truncate font-mono" title={card.path}>
          {card.path}
        </span>
        {card.computerPath !== undefined && (
          <span
            data-testid="bot-desktop-file-target"
            className="text-caption text-text-3 truncate font-mono"
            title={card.computerPath}
          >
            {card.computerPath}
          </span>
        )}
        <span className="text-muted-foreground text-label">
          <FileSummary card={card} />
        </span>
      </span>
      <span className="text-text-3 text-caption shrink-0">{verb}</span>
    </div>
  );
}

/**
 * 桌面节点的终端卡（SIGLA-2255）：复用云电脑终端卡，命令 / 退出码 / 耗时 / 输出都在同一套视觉里；
 * 另加放行来源（电脑 / 手机 / 已信任）与残留进程两行。
 */
export function BotDesktopCommandCard({
  card,
  output,
  toolCallId,
  showTargetLabel = true,
  onOpenComputers,
}: {
  readonly card: DesktopCommandCard;
  readonly output: string;
  readonly toolCallId: string;
  readonly showTargetLabel?: boolean;
  readonly onOpenComputers?: (() => void) | undefined;
}) {
  return (
    <BotComputerExecCard
      view={desktopCommandExecView(card, output, toolCallId)}
      side={card.side}
      {...(card.byName === undefined || card.byName === null ? {} : { byName: card.byName })}
      showTargetLabel={showTargetLabel}
      onOpenComputers={onOpenComputers}
      stoppedByRun={card.status === "stopped"}
      {...(card.leftoverProcesses === undefined
        ? {}
        : { leftoverProcesses: card.leftoverProcesses })}
    />
  );
}

function FileSummary({ card }: { readonly card: DesktopFileCard }) {
  const { i18n } = useLingui();
  const size = card.sizeBytes === undefined ? null : formatBytes(i18n, card.sizeBytes);
  switch (card.op) {
    case "list": {
      const count = i18n.number(card.count ?? 0);
      return <Trans>{count} items</Trans>;
    }
    case "read": {
      if (card.lines === undefined) return size === null ? null : <>{size}</>;
      const from = i18n.number(card.lines.from);
      const to = i18n.number(card.lines.from + Math.max(card.lines.count - 1, 0));
      const total = i18n.number(card.lines.total);
      return (
        <Trans>
          Lines {from}–{to} of {total}
        </Trans>
      );
    }
    case "write":
      if (size === null) return null;
      return card.overwrote === true ? (
        <Trans>{size} · replaced the existing file</Trans>
      ) : (
        <Trans>{size} · new file</Trans>
      );
    case "copy":
      if (size === null) return <Trans>Copied to the cloud computer</Trans>;
      return <Trans>{size} · copied to the cloud computer</Trans>;
  }
}

/** 文件大小：字节 / KB / MB（1024 进位，最多一位小数）。 */
function formatBytes(i18n: ReturnType<typeof useLingui>["i18n"], bytes: number): string {
  if (bytes < 1024) return i18n._(msg`${i18n.number(bytes)} bytes`);
  const kb = bytes / 1024;
  if (kb < 1024) return i18n._(msg`${i18n.number(kb, { maximumFractionDigits: 1 })} KB`);
  return i18n._(msg`${i18n.number(kb / 1024, { maximumFractionDigits: 1 })} MB`);
}

/** 路径最后一段（目录结尾的斜杠去掉）；根目录原样。 */
function baseNameOf(path: string): string {
  const trimmed = path.length > 1 ? path.replace(/\/+$/, "") : path;
  const name = trimmed.slice(trimmed.lastIndexOf("/") + 1);
  return name === "" ? trimmed : name;
}

/**
 * 后台命令卡（SIGLA-2256，ADR-0277 §8）：命令 + 状态行（运行中 / 已结束 / 已停止，时长、退出码）。状态按 `commandId` 读 DO 镜像，
 * 在跑时列表每 10 s 重拉；卡上只给「停止」（收紧，不二次确认）。
 */
export function BotDesktopBackgroundCard({
  card,
  session,
}: {
  readonly card: DesktopBackgroundCard;
  readonly session: BotOwnerSession | null;
}) {
  const { t } = useLingui();
  const nodes = useBotDesktopNodes(session, ACTIVE_MARKET_DATA_DEMAND);
  const stop = useStopBackgroundCommand(session);
  const statusLine = useBackgroundStatusLine();
  const nodeId = card.executionTarget.kind === "desktop" ? card.executionTarget.nodeId : null;
  const view =
    nodes.data?.nodes
      .find((node) => node.nodeId === nodeId)
      ?.commands.find((command) => command.commandId === card.commandId) ?? null;
  const display = desktopBackgroundDisplay(card.startedAt, view);
  const onStop = () => {
    if (nodeId !== null) stop.run(nodeId, card.commandId);
  };
  return (
    <div
      data-testid="bot-desktop-background"
      data-phase={display.phase}
      className="rounded-container ring-border flex items-start gap-2.5 px-3 py-2.5 ring-1"
    >
      <Terminal className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-text-3 text-caption">{t`Background command`}</span>
        <span className="text-body line-clamp-2 font-mono break-all" title={card.command}>
          {card.command}
        </span>
        <span
          className={cn("text-label", display.failed ? "text-warning" : "text-muted-foreground")}
        >
          {display.phase === "running" && (
            <Loader2 className="mr-1 inline size-3 animate-spin align-[-1px]" aria-hidden="true" />
          )}
          {statusLine(display)}
        </span>
      </span>
      {display.phase === "running" && session !== null && (
        <Button
          type="button"
          size="small"
          variant="outline"
          data-testid="bot-desktop-background-stop"
          loading={stop.pending}
          leftIcon={<Square className="size-3" aria-hidden="true" />}
          onClick={onStop}
        >
          {t`Stop`}
        </Button>
      )}
    </div>
  );
}

/** 确认状态卡（6 态）：只显示状态，不给批准按钮。 */
export function BotDesktopConfirmationCard({ card }: { readonly card: DesktopConfirmationCard }) {
  const { t } = useLingui();
  const title =
    card.state === "pending"
      ? t`Waiting for your OK`
      : card.state === "allowed"
        ? t`Allowed`
        : card.state === "denied"
          ? t`Declined`
          : card.state === "timeout"
            ? t`No answer`
            : card.state === "user_away"
              ? t`You weren't at the computer`
              : t`Started without asking`;
  return (
    <div
      role="status"
      data-testid="bot-desktop-confirmation"
      data-state={card.state}
      className="bg-fill-2 rounded-container flex items-start gap-2.5 px-3 py-2.5"
    >
      <ConfirmationIcon state={card.state} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-body font-medium">{title}</span>
        <span className="text-muted-foreground text-label">
          <ConfirmationDetail card={card} />
        </span>
      </span>
    </div>
  );
}

/** 确认状态卡的说明行：点名电脑 / 手机（SIGLA-2264；旧卡没有手机名时回落到「your phone」）。 */
function ConfirmationDetail({ card }: { readonly card: DesktopConfirmationCard }) {
  const { t } = useLingui();
  const name =
    card.executionTarget.kind === "desktop" ? card.executionTarget.name : t`the cloud computer`;
  // 手机来源：有名字写名字，没有（旧卡 / 镜像缺名字）退回「your phone」。
  const phoneName = card.by === "phone" ? (card.byName ?? null) : undefined;
  switch (card.state) {
    case "pending":
      return <Trans>Confirm it on {name}, or on your approval phone.</Trans>;
    case "allowed":
      if (phoneName === undefined) return <Trans>You allowed it on {name}.</Trans>;
      if (phoneName === null) return t`You allowed it on your phone.`;
      return <Trans>You allowed it on {phoneName}.</Trans>;
    case "denied":
      if (phoneName === undefined)
        return <Trans>You declined it on {name}. Your bot will ask how to continue.</Trans>;
      if (phoneName === null)
        return t`You declined it on your phone. Your bot will ask how to continue.`;
      return <Trans>You declined it on {phoneName}. Your bot will ask how to continue.</Trans>;
    case "timeout":
      return t`Nobody answered within five minutes, so this step didn't run.`;
    case "user_away":
      return t`The computer was locked and no approval phone is set up, so this step didn't run.`;
    case "trusted":
      return <Trans>{name} is trusted, so this step didn’t need confirmation.</Trans>;
  }
}

function ConfirmationIcon({ state }: { readonly state: DesktopConfirmationCard["state"] }) {
  const { t } = useLingui();
  const className = "size-4 shrink-0 mt-0.5";
  switch (state) {
    case "pending":
      return (
        <Loader2
          className={cn(className, "text-muted-foreground animate-spin")}
          aria-label={t`Waiting`}
        />
      );
    case "allowed":
      return <Check className={cn(className, "text-success")} aria-label={t`Allowed`} />;
    case "denied":
      return <Ban className={cn(className, "text-short")} aria-label={t`Declined`} />;
    case "timeout":
      return <TimerOff className={cn(className, "text-warning")} aria-label={t`No answer`} />;
    case "user_away":
      return <Lock className={cn(className, "text-muted-foreground")} aria-label={t`Locked`} />;
    case "trusted":
      return (
        <ShieldCheck className={cn(className, "text-muted-foreground")} aria-label={t`Trusted`} />
      );
  }
}

/**
 * 出卡类错误码的固定文案卡（§7 / SIGLA-2264）：只有三类错误带导航——离線、能力暂停、忙，因为只有它们去执行端设置
 * 能看到或处理点什么；硬拦 / 上限 / 运维暂停不出导航。`onOpenComputers` = 侧栏窄列里就地压栈。
 */
export function BotDesktopErrorCard({
  card,
  onOpenComputers,
}: {
  readonly card: DesktopErrorCardView;
  readonly onOpenComputers?: () => void;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigable =
    card.code === "desktop_offline" ||
    card.code === "capability_unavailable" ||
    card.code === "desktop_busy";
  return (
    <div
      role="status"
      data-testid="bot-desktop-error"
      data-code={card.code}
      className="bg-fill-2 rounded-container flex items-start gap-2.5 px-3 py-2.5"
    >
      <ErrorIcon code={card.code} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-body font-medium">
          <ErrorTitle card={card} />
        </span>
        <span className="text-muted-foreground text-label">
          <ErrorDetail card={card} />
        </span>
        {navigable &&
          (onOpenComputers === undefined ? (
            <Link
              to="/$locale/bot/settings"
              params={{ locale }}
              hash="execution"
              className="text-foreground text-label font-medium hover:opacity-80"
            >
              {t`Open your computers`}
            </Link>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="small"
              onClick={onOpenComputers}
              data-testid="bot-desktop-error-open-computers"
              className="text-foreground text-label h-auto w-fit justify-start p-0 font-medium hover:bg-transparent"
              // 点击就地压栈到侧栏里的 Where bots run（标题见 `web-bot-dock-execution`）。
            >
              {t`Open your computers`}
            </Button>
          ))}
      </span>
    </div>
  );
}

function ErrorTitle({ card }: { readonly card: DesktopErrorCardView }) {
  const { t } = useLingui();
  const name = card.name;
  switch (card.code) {
    case "desktop_offline":
      return name === null ? (
        <Trans>Your computer is offline</Trans>
      ) : (
        <Trans>{name} is offline</Trans>
      );
    case "desktop_unavailable":
      return <>{t`Your computers are paused`}</>;
    case "capability_unavailable":
      return <>{t`That capability is paused`}</>;
    case "desktop_stopped":
      return <>{t`Stopped`}</>;
    case "desktop_busy":
      return <>{t`Your computer is busy`}</>;
    case "computer_unavailable":
      return <>{t`The cloud computer isn't available`}</>;
    case "computer_allowance_exhausted":
      return <>{t`Today's cloud computer allowance is used up`}</>;
    case "blocked_finance_site":
      return <>{t`Exchange and wallet pages are read-only`}</>;
    case "blocked_protected_path":
      return <>{t`That location is protected`}</>;
    case "browser_unavailable":
      return <>{t`Chrome isn't available`}</>;
    case "file_too_large":
      return <>{t`That file is too large`}</>;
    case "command_timeout":
      return <>{t`The command hit its time limit`}</>;
    default:
      return <>{t`That step didn't run`}</>;
  }
}

function ErrorDetail({ card }: { readonly card: DesktopErrorCardView }) {
  const { i18n } = useLingui();
  const seenAt = card.lastSeenAt === null ? null : new Date(card.lastSeenAt);
  switch (card.code) {
    case "desktop_offline":
      return seenAt === null || Number.isNaN(seenAt.getTime()) ? (
        <Trans>This step didn’t run. Open Sigla on that computer and try again.</Trans>
      ) : (
        <Trans>
          Last seen {i18n.date(seenAt)}. This step didn’t run; open Sigla on that computer and try
          again.
        </Trans>
      );
    case "desktop_unavailable":
      return <Trans>This feature is temporarily unavailable. Your bot answered without it.</Trans>;
    case "capability_unavailable":
      return (
        <Trans>It’s temporarily disabled on your computer. Your bot answered without it.</Trans>
      );
    case "desktop_stopped":
      return <Trans>You stopped the bot on your computer, so this step didn’t run.</Trans>;
    case "desktop_busy":
      return (
        <Trans>
          It’s already doing as much as it can. This step didn’t run; ask again in a moment.
        </Trans>
      );
    case "computer_unavailable":
      return <Trans>The file wasn’t copied. Ask again once the cloud computer is back.</Trans>;
    case "computer_allowance_exhausted":
      return (
        <Trans>
          The file wasn’t copied. The cloud computer is paused until the allowance resets.
        </Trans>
      );
    case "blocked_finance_site":
      return (
        <Trans>Your bot can read them but never act on them. Nothing else will be tried.</Trans>
      );
    case "blocked_protected_path":
      return <Trans>Your bot can’t read or change it, and won’t try another way.</Trans>;
    case "browser_unavailable":
      return <Trans>Open Chrome on that computer, then ask again.</Trans>;
    case "file_too_large":
      return <Trans>Your bot answered without it.</Trans>;
    case "command_timeout":
      return <Trans>It was stopped; your bot saw what it printed before that.</Trans>;
    default:
      return <Trans>Your bot answered without it.</Trans>;
  }
}

function ErrorIcon({ code }: { readonly code: DesktopErrorCode }) {
  const { t } = useLingui();
  const className = "size-4 shrink-0 mt-0.5";
  switch (code) {
    case "desktop_offline":
      return <WifiOff className={cn(className, "text-muted-foreground")} aria-label={t`Offline`} />;
    case "desktop_busy":
      return <Inbox className={cn(className, "text-muted-foreground")} aria-label={t`Busy`} />;
    case "blocked_finance_site":
    case "blocked_protected_path":
      return <ShieldOff className={cn(className, "text-warning")} aria-label={t`Blocked`} />;
    default:
      return (
        <AlertCircle
          className={cn(className, "text-muted-foreground")}
          aria-label={t`Unavailable`}
        />
      );
  }
}

/** 站点：`https://example.com/a/b` → `example.com`（坏 URL 原样返回）。 */
function siteOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
