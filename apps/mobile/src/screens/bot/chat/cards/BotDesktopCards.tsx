// 桌面节点线程卡（SIGLA-2261，mobile 对齐 web `BotDesktopCards`；规格 `docs/bot/desktop-node.md` §4.3 / §7 / §10.6；读模型在
// `@sigla/bot` 的 `desktopCardsOf`，这里只格式化，msgid 与 web 一致）：
// - 网页卡：bot 读了哪一页（标题 + 站点），不带正文；
// - 文件卡：列 / 读 / 写 / 复制到云电脑了哪个路径，不带内容；
// - 终端卡：复用云电脑终端卡，加放行来源与残留进程；
// - 动作确认状态卡 6 态：**卡上不放批准按钮**（手机的批准入口是推送与批准卡 `/desktop-approval`）；
// - 后台命令卡：实时状态读 DO 镜像（`GET /desktop-nodes`），卡上只给「停止」；
// - 出卡类错误码的固定文案卡：只给「打开你的电脑」一个导航动作，不给任何放宽按钮。
// 卡头「在 <电脑名> 上」由 `BotExecutionTargetLabel` 统一渲染。
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { BotOwnerSession } from "@sigla/bot";
import {
  useBotDesktopNodes,
  type DesktopBackgroundCard,
  type DesktopBrowserCard,
  type DesktopConfirmationCard,
  type DesktopErrorCardView,
  type DesktopErrorCode,
  type DesktopFileCard,
  type DesktopThreadCard,
  type ExecutionTarget,
} from "@sigla/execution-target";
import { desktopBackgroundDisplay, desktopCommandExecView } from "@sigla/execution-target/shell";

import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Button, Icon, Spinner, toneClass, type IconName } from "../../../../ui";
import { useBackgroundStatusLine, useStopBackgroundCommand } from "../../desktopNodeCopy";
import { BotExecutionTargetLabel } from "./BotExecutionTargetLabel";
import { BotComputerExecCard } from "./computer/BotComputerExecCard";

const CARD = "flex-row items-start gap-[10px] rounded-card bg-card px-[14px] py-[12px]";
/** 状态 / 错误卡：灰底，与可点的结果卡区分。 */
const NOTICE_CARD = "flex-row items-start gap-[10px] rounded-card bg-fill-2 px-[14px] py-[12px]";

export function BotDesktopThreadCard({
  card,
  session,
  showTargetLabel = true,
}: {
  card: DesktopThreadCard;
  /** 后台命令卡要读镜像、发停止；没有会话就只显示启动时的那部分。 */
  session?: BotOwnerSession | null;
  /** 一次工具调用只出一行「On <名字>」（SIGLA-2265）：确认卡与结果卡共用第一张卡的标签。 */
  showTargetLabel?: boolean;
}) {
  switch (card.kind) {
    case "browser":
      return (
        <CardShell target={card.card.executionTarget} showTargetLabel={showTargetLabel}>
          <BotDesktopBrowserCard card={card.card} />
        </CardShell>
      );
    case "file":
      return (
        <CardShell target={card.card.executionTarget} showTargetLabel={showTargetLabel}>
          <BotDesktopFileCard card={card.card} />
        </CardShell>
      );
    case "command":
      return (
        <BotComputerExecCard
          view={desktopCommandExecView(card.card, card.output, card.toolCallId)}
          side={card.card.side}
          {...(card.card.byName === undefined || card.card.byName === null
            ? {}
            : { byName: card.card.byName })}
          showTargetLabel={showTargetLabel}
          stoppedByRun={card.card.status === "stopped"}
          {...(card.card.leftoverProcesses === undefined
            ? {}
            : { leftoverProcesses: card.card.leftoverProcesses })}
        />
      );
    case "confirmation":
      return (
        <CardShell target={card.card.executionTarget} showTargetLabel={showTargetLabel}>
          <BotDesktopConfirmationCard card={card.card} />
        </CardShell>
      );
    case "background":
      return (
        <CardShell target={card.card.executionTarget} showTargetLabel={showTargetLabel}>
          <BotDesktopBackgroundCard card={card.card} session={session ?? null} />
        </CardShell>
      );
    case "error":
      return <BotDesktopErrorCard card={card} />;
  }
}

function CardShell({
  target,
  showTargetLabel,
  children,
}: {
  target: ExecutionTarget;
  showTargetLabel: boolean;
  children: ReactNode;
}) {
  return (
    <View className="gap-1">
      {showTargetLabel && <BotExecutionTargetLabel target={target} />}
      {children}
    </View>
  );
}

/** 网页卡：标题（过长省略）+ 站点。标题为空时回落到站点。 */
function BotDesktopBrowserCard({ card }: { card: DesktopBrowserCard }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const site = siteOf(card.url);
  const title = card.title.trim() === "" ? site : card.title;
  return (
    <View testID="bot-desktop-browser" className={CARD}>
      <Icon name="globe-outline" size={16} color={colors.text3} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-body font-semibold text-foreground" numberOfLines={1}>
          {title}
        </Text>
        <Text className="text-caption text-text-3" numberOfLines={1}>
          {site}
        </Text>
      </View>
      <Text className="text-caption text-text-3">{t`Read`}</Text>
    </View>
  );
}

const FILE_ICONS: Record<DesktopFileCard["op"], IconName> = {
  list: "folder-open-outline",
  read: "document-text-outline",
  write: "create-outline",
  copy: "cloud-outline",
};

/** 文件卡：文件名 / 目录 + 完整路径 + 一行摘要（条数 / 行范围 / 写入大小与新建或覆盖 / 复制到云电脑）。不显示内容。 */
function BotDesktopFileCard({ card }: { card: DesktopFileCard }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const verb =
    card.op === "list"
      ? t`Listed`
      : card.op === "read"
        ? t`Read`
        : card.op === "copy"
          ? t`Copied`
          : t`Wrote`;
  return (
    <View testID={`bot-desktop-file-${card.op}`} className={CARD}>
      <Icon name={FILE_ICONS[card.op]} size={16} color={colors.text3} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-body font-semibold text-foreground" numberOfLines={1}>
          {baseNameOf(card.path)}
        </Text>
        <Text className="font-mono text-caption text-text-3" numberOfLines={1}>
          {card.path}
        </Text>
        {card.computerPath !== undefined && (
          <Text
            testID="bot-desktop-file-target"
            className="font-mono text-caption text-text-3"
            numberOfLines={1}
          >
            {card.computerPath}
          </Text>
        )}
        <Text className="text-label text-muted-foreground">
          <FileSummary card={card} />
        </Text>
      </View>
      <Text className="text-caption text-text-3">{verb}</Text>
    </View>
  );
}

function FileSummary({ card }: { card: DesktopFileCard }) {
  const { i18n } = useLingui();
  const size = card.sizeBytes === undefined ? null : formatBytes(i18n, card.sizeBytes);
  switch (card.op) {
    case "list": {
      const count = i18n.number(card.count ?? 0);
      return <Trans>{count} items</Trans>;
    }
    case "read": {
      if (card.lines === undefined) return size;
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

/** 文件大小：字节 / KB / MB（1024 进位，最多一位小数）；同 web。 */
function formatBytes(i18n: I18n, bytes: number): string {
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

/** 站点：`https://example.com/a/b` → `example.com`（坏 URL 原样返回）。 */
function siteOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * 后台命令卡（SIGLA-2256）：命令 + 状态行（运行中 / 已结束 / 已停止）。状态按 `commandId` 读 DO 镜像（在跑时列表每 10 s 重拉）；
 * 卡上只给「停止」（收紧，不二次确认）。
 */
function BotDesktopBackgroundCard({
  card,
  session,
}: {
  card: DesktopBackgroundCard;
  session: BotOwnerSession | null;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const demand = useScreenDemand();
  const nodes = useBotDesktopNodes(session, demand);
  const stop = useStopBackgroundCommand(session);
  const statusLine = useBackgroundStatusLine();
  const nodeId = card.executionTarget.kind === "desktop" ? card.executionTarget.nodeId : null;
  const view =
    nodes.data?.nodes
      .find((node) => node.nodeId === nodeId)
      ?.commands.find((command) => command.commandId === card.commandId) ?? null;
  const display = desktopBackgroundDisplay(card.startedAt, view);
  return (
    <View testID={`bot-desktop-background-${display.phase}`} className={CARD}>
      <Icon name="terminal-outline" size={16} color={colors.text3} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-caption text-text-3">{t`Background command`}</Text>
        <Text className="font-mono text-body text-foreground" numberOfLines={2}>
          {card.command}
        </Text>
        <View className="flex-row items-center gap-1">
          {display.phase === "running" && <Spinner tone="neutral" />}
          <Text
            testID="bot-desktop-background-status"
            className={`text-label ${toneClass(display.failed ? "warning" : "neutral")}`}
          >
            {statusLine(display)}
          </Text>
        </View>
      </View>
      {display.phase === "running" && session !== null && nodeId !== null && (
        <Button
          testID="bot-desktop-background-stop"
          variant="secondary"
          size="small"
          leftIcon="stop"
          loading={stop.pending}
          onPress={() => stop.run(nodeId, card.commandId)}
        >
          {t`Stop`}
        </Button>
      )}
    </View>
  );
}

/** 确认状态卡（6 态）：只显示状态，不给批准按钮。 */
function BotDesktopConfirmationCard({ card }: { card: DesktopConfirmationCard }) {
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
    <View
      accessibilityRole="text"
      testID={`bot-desktop-confirmation-${card.state}`}
      className={NOTICE_CARD}
    >
      <ConfirmationIcon state={card.state} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-body font-semibold text-foreground">{title}</Text>
        <Text className="text-label text-muted-foreground">
          <ConfirmationDetail card={card} />
        </Text>
      </View>
    </View>
  );
}

/** 确认状态卡的说明行：点名电脑 / 手机（SIGLA-2265；旧卡没有手机名时回落到「your phone」）。 */
function ConfirmationDetail({ card }: { card: DesktopConfirmationCard }) {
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

function ConfirmationIcon({ state }: { state: DesktopConfirmationCard["state"] }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  switch (state) {
    case "pending":
      return <Spinner tone="neutral" accessibilityLabel={t`Waiting`} />;
    case "allowed":
      return <Icon name="checkmark-circle-outline" size={16} color={colors.long} />;
    case "denied":
      return <Icon name="ban-outline" size={16} color={colors.short} />;
    case "timeout":
      return <Icon name="timer-outline" size={16} color={colors.warning} />;
    case "user_away":
      return <Icon name="lock-closed-outline" size={16} color={colors.text3} />;
    case "trusted":
      return <Icon name="shield-checkmark-outline" size={16} color={colors.text3} />;
  }
}

/**
 * 出卡类错误码的固定文案卡（§7 / SIGLA-2265）：只有三类错误带导航——离线、能力暂停、忙，因为只有它们去执行端设置
 * 能看到或处理点什么；硬拦 / 上限 / 运维暂停不出导航。
 */
function BotDesktopErrorCard({ card }: { card: DesktopErrorCardView }) {
  const { t } = useLingui();
  const router = useRouter();
  const navigable =
    card.code === "desktop_offline" ||
    card.code === "capability_unavailable" ||
    card.code === "desktop_busy";
  return (
    <View testID={`bot-desktop-error-${card.code}`} className={NOTICE_CARD}>
      <ErrorIcon code={card.code} />
      <View className="min-w-0 flex-1 items-start gap-0.5">
        <Text className="text-body font-semibold text-foreground">
          <ErrorTitle card={card} />
        </Text>
        <Text className="text-label text-muted-foreground">
          <ErrorDetail card={card} />
        </Text>
        {navigable && (
          <Button
            testID="bot-desktop-error-open"
            variant="link"
            size="small"
            onPress={() => router.push("/bot-computers")}
          >
            {t`Open your computers`}
          </Button>
        )}
      </View>
    </View>
  );
}

function ErrorTitle({ card }: { card: DesktopErrorCardView }) {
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
      return t`Your computers are paused`;
    case "capability_unavailable":
      return t`That capability is paused`;
    case "desktop_stopped":
      return t`Stopped`;
    case "desktop_busy":
      return t`Your computer is busy`;
    case "computer_unavailable":
      return t`The cloud computer isn't available`;
    case "computer_allowance_exhausted":
      return t`Today's cloud computer allowance is used up`;
    case "blocked_finance_site":
      return t`Exchange and wallet pages are read-only`;
    case "blocked_protected_path":
      return t`That location is protected`;
    case "browser_unavailable":
      return t`Chrome isn't available`;
    case "file_too_large":
      return t`That file is too large`;
    case "command_timeout":
      return t`The command hit its time limit`;
    default:
      return t`That step didn't run`;
  }
}

function ErrorDetail({ card }: { card: DesktopErrorCardView }) {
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

function ErrorIcon({ code }: { code: DesktopErrorCode }) {
  const colors = useThemeColors();
  switch (code) {
    case "desktop_offline":
      return <Icon name="cloud-offline-outline" size={16} color={colors.text3} />;
    case "desktop_busy":
      return <Icon name="file-tray-outline" size={16} color={colors.text3} />;
    case "blocked_finance_site":
    case "blocked_protected_path":
      return <Icon name="shield-checkmark-outline" size={16} color={colors.warning} />;
    default:
      return <Icon name="alert-circle-outline" size={16} color={colors.text3} />;
  }
}
