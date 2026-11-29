import type { InboxTarget } from "@sigo/notifications/contract";
import type {
  InboxEntry,
  InboxMarkAction,
  InboxRequest,
  TerminalReference,
} from "@sigo/terminals/contract";
import { useEffect, useEffectEvent, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";

import { refusalMessages } from "../account/computer-screen.tsx";
import { EnvironmentError, markInboxEntry, openInboxItem } from "../environment-api.ts";
import { AccessRefused } from "../environment/join.ts";
import { relayConnectionFor } from "../environment/relay.ts";
import { registerPushAll } from "../push-notifications.ts";
import type { TerminalPlace } from "../terminal-link.ts";
import { Button, Callout, EmptyState, Inset, SectionTitle, SkeletonList } from "../ui/index.ts";
import type { ComputerInbox } from "./account-inbox-feed.ts";
import { ComputerUnreachable } from "./computer-unreachable.tsx";
import { HandoffCard } from "./inbox-handoff.tsx";
import { InboxHeader } from "./inbox-header.tsx";
import { FoldedRow, GroupSection, type RowContext } from "./inbox-rows.tsx";
import {
  accountInboxView,
  effectiveFilter,
  inboxEntryForReference,
  inboxFallbackForReference,
  terminalPlace,
  type ComputerFilter,
  type DegradedComputer,
  isOffline,
} from "./inbox-view.ts";
import { QuickReply } from "./quick-reply.tsx";

// 手机 Inbox 标签（IOSInbox / AndroidInbox）：账号下所有电脑的条目合并成四色分组，顶部按电脑筛选；
// 离线电脑的条目保留并标为离线。点按推送或 blocked 条目时先向那台电脑核对请求，仍有效才进终端。
// 已读、稍后提醒存在各自那台电脑上（Inbox 标记），所有受信设备一致；这里只发标记，结果经 Inbox 流回来。

const messages = {
  handled: "这项请求已处理。",
  superseded: "这项请求已被新请求替代。",
  unverifiable: "无法核对原请求的身份。请从 Inbox 打开终端确认。",
  terminal_unavailable: "原终端已结束或失效。",
  core_unavailable: "暂时无法连接此 core，请重试。",
};

/**
 * 要核对的请求：点按推送带来的，或点开的 blocked 条目。带 `reply` 时不进终端，而是打开这项请求的
 * 快速回复页（锁屏动作过期或结果未知、Android 12 以下进 App 确认按键）。
 */
export interface InboxVerification {
  environmentId: string;
  target: InboxTarget;
  reply?: InboxRequest;
}

function sameTerminal(a: TerminalReference, b: TerminalReference) {
  return a.environmentId === b.environmentId && a.coreId === b.coreId && a.address === b.address;
}

function verificationFailure(error: unknown) {
  if (error instanceof AccessRefused) return refusalMessages[error.reason];
  if (error instanceof EnvironmentError && error.status === 404) return "此提醒已失效。";
  return "暂时无法核对这项请求，请重试。";
}

/**
 * 宽窗口（iPad 双栏）里在右栏内联打开的快速回复：条目、请求和菜单动作都由 Inbox 交出去，
 * 右栏照手机的快速回复渲染（同一套核对、过期页和接管确认），只是不弹页。
 */
export interface InlineQuickReply {
  entry: InboxEntry;
  request: InboxRequest;
  computerName: string;
  onMark: (action: InboxMarkAction) => void;
  onShowInSpaces: () => void;
}

/** 每 30 秒走一次的当前时间：Inbox 与快速回复的等待时长用。 */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** 核对请求：仍有效就打开终端，否则说明原因。 */
function useVerification(
  service: URL,
  initial: InboxVerification | undefined,
  openTerminal: (reference: TerminalReference) => void,
) {
  const [verifying, setVerifying] = useState(initial);
  const [notice, setNotice] = useState<{ text: string; failed: boolean }>();
  const navigate = useEffectEvent(openTerminal);
  useEffect(() => {
    if (!verifying) return;
    const controller = new AbortController();
    const { signal } = controller;
    openInboxItem(relayConnectionFor(service, verifying.environmentId), verifying.target, signal)
      .then(
        (result) => {
          if (signal.aborted) return;
          if (result.status === "current") navigate(result.reference);
          else setNotice({ text: messages[result.status], failed: false });
        },
        (error: unknown) => {
          if (!signal.aborted) setNotice({ text: verificationFailure(error), failed: true });
        },
      )
      .finally(() => {
        if (!signal.aborted) setVerifying(undefined);
      });
    return () => controller.abort();
  }, [service, verifying]);
  return {
    verifying: verifying !== undefined,
    notice,
    verify(next: InboxVerification) {
      setNotice(undefined);
      setVerifying(next);
    },
  };
}

export function InboxScreen({
  service,
  inboxes,
  onRetry,
  initialVerification,
  selected,
  onInlineReply,
  openTerminal,
  showInSpaces,
  onSettings,
}: {
  service: URL;
  inboxes: readonly ComputerInbox[];
  onRetry: (environmentId: string) => void;
  initialVerification?: InboxVerification | undefined;
  /** 宽窗口侧栏里高亮的条目（右栏正在看的终端）。 */
  selected?: TerminalReference | undefined;
  /** 给出时（宽窗口）长按快速回复交给右栏内联打开，不弹页。 */
  onInlineReply?: ((reply: InlineQuickReply) => void) | undefined;
  /** `title`：点开条目时已知的终端标题；`place`：真实工作目录与电脑名，页头副标题用。 */
  openTerminal: (reference: TerminalReference, title?: string, place?: TerminalPlace) => void;
  /** 快速回复菜单「在 Space 中显示」：切到 Spaces 并打开这台电脑。 */
  showInSpaces: (computer: { id: string; name: string }) => void;
  /** 顶栏右上角齿轮。 */
  onSettings: () => void;
}) {
  const [chosen, setFilter] = useState<ComputerFilter>({ kind: "all" });
  /** 打开的快速回复：长按等你处理条目，或从推送带来的请求（条目是同一终端现在的那条）。 */
  const [replying, setReplying] = useState<{ entry: InboxEntry; request: InboxRequest }>();
  /** 推送要打开快速回复页，等那台电脑的 Inbox 到了再找条目。 */
  const [pendingReply, setPendingReply] = useState(
    initialVerification?.reply ? initialVerification : undefined,
  );
  const [foldedOpen, setFoldedOpen] = useState(false);
  const [markFailed, setMarkFailed] = useState(false);
  const now = useNow();
  const verification = useVerification(
    service,
    initialVerification?.reply ? undefined : initialVerification,
    openVerified,
  );
  if (pendingReply?.reply) {
    const { environmentId, reply } = pendingReply;
    const computer = inboxes.find(({ computer }) => computer.id === environmentId);
    if (computer?.inbox || computer?.refused) {
      setPendingReply(undefined);
      const entry = computer.inbox?.entries.find(({ reference }) =>
        sameTerminal(reference, reply.reference),
      );
      // 终端已不在：退回核对，说明原因。
      if (entry) setReplying({ entry, request: reply });
      else verification.verify({ environmentId, target: { request: reply } });
    }
  }
  const filter = effectiveFilter(chosen, inboxes);
  const view = accountInboxView(inboxes, filter);
  const [attention, active, done, idle] = view.sections;
  const { handoff } = view;
  const entries =
    view.sections.reduce((count, { rows }) => count + rows.length, 0) + view.snoozed.length;
  const later = view.snoozed.length
    ? {
        group: "attention" as const,
        rows: view.snoozed.map((entry) => ({ entry, helpers: [] })),
      }
    : undefined;

  /** 发一次标记；失败时提示，不在本地先改样式（标记以电脑为准）。 */
  function mark(entry: InboxEntry, action: InboxMarkAction, quiet = false) {
    setMarkFailed(false);
    markInboxEntry(
      relayConnectionFor(service, entry.reference.environmentId),
      entry,
      action,
      AbortSignal.timeout(15_000),
    ).catch(() => {
      if (!quiet) setMarkFailed(true);
    });
  }

  /** 终端页副标题只取真实目录名和电脑名；缺目录时交给页头回落地址 · core。 */
  function placeOf(entry: InboxEntry) {
    const computer = inboxes.find(
      ({ computer: candidate }) => candidate.id === entry.reference.environmentId,
    )?.computer;
    return terminalPlace(entry, computer?.name);
  }

  /** 核对成功后只拿得到终端引用：回到 Inbox 里找回条目，恢复标题与目录；找不到才用地址兜底。 */
  function openVerified(reference: TerminalReference) {
    const entry = inboxEntryForReference(inboxes, reference);
    if (entry) return openTerminal(entry.reference, entry.title, placeOf(entry));
    const fallback = inboxFallbackForReference(inboxes, reference);
    if (fallback) return openTerminal(fallback.reference, fallback.title);
    openTerminal(reference);
  }

  function open(entry: InboxEntry) {
    // 点开即已读；记不下也照常打开，下次打开再记。
    if (!entry.mark.read) mark(entry, "read", true);
    if (entry.state !== "blocked")
      return openTerminal(entry.reference, entry.title, placeOf(entry));
    verification.verify({
      environmentId: entry.reference.environmentId,
      target: entry.request ? { request: entry.request } : { terminal: entry.reference },
    });
  }

  function quickReply(entry: InboxEntry) {
    if (!entry.request) return;
    if (!onInlineReply) return setReplying({ entry, request: entry.request });
    const computer = view.computers.get(entry.reference.environmentId);
    onInlineReply({
      entry,
      request: entry.request,
      computerName: computer?.name ?? "",
      onMark: (action) => mark(entry, action),
      onShowInSpaces: () =>
        showInSpaces({ id: entry.reference.environmentId, name: computer?.name ?? "" }),
    });
  }

  const context: RowContext = {
    service,
    computers: view.computers,
    now,
    disabled: verification.verifying,
    selected,
    onOpen: open,
    onOpenTerminal: (entry) => openTerminal(entry.reference, entry.title, placeOf(entry)),
    onMark: mark,
    onQuickReply: quickReply,
  };
  const replyComputer = replying && view.computers.get(replying.entry.reference.environmentId);
  const waiting = entries === 0 && view.degraded.length === 0 && view.loading > 0;
  return (
    <>
      <ScrollView contentContainerStyle={styles.content} testID="inbox-screen">
        <InboxHeader
          inboxes={inboxes}
          filter={filter}
          onFilter={setFilter}
          onSettings={onSettings}
        />
        {handoff && (
          <HandoffCard
            handoff={handoff.handoff}
            computerName={handoff.computer.name}
            disabled={verification.verifying}
            onOpen={() => openTerminal(handoff.handoff.reference, handoff.handoff.title)}
          />
        )}
        <Inset className="gap-3">
          {verification.notice && (
            <Callout
              tone={verification.notice.failed ? "destructive" : "accent"}
              alert={verification.notice.failed}
              testID="inbox-notice"
            >
              {verification.notice.text}
            </Callout>
          )}
          {markFailed && (
            <Callout tone="destructive" alert testID="inbox-mark-failed">
              没能记下标记，请重试。
            </Callout>
          )}
          {verification.verifying && (
            <SkeletonList
              count={1}
              accessibilityLabel="正在核实请求"
              itemClassName="h-[52px] w-full rounded-card"
            />
          )}
          {/* IOSStateOffline：离线电脑顶部一张「连不上」卡片，条目保留为失联前的状态。 */}
          {inboxes
            .filter(
              (inbox) =>
                isOffline(inbox) &&
                !view.degraded.some(({ computer }) => computer.id === inbox.computer.id),
            )
            .map(({ computer }) => (
              <ComputerUnreachable
                key={computer.id}
                name={computer.name}
                reason="那台机器上的 agent 照常运行，恢复后这里自动更新。"
                onRetry={() => onRetry(computer.id)}
                testID={`inbox-offline-${computer.id}`}
              />
            ))}
          {view.refused.map(({ computer, reason }) => (
            <ComputerUnreachable
              key={computer.id}
              name={computer.name}
              reason={reason}
              onRetry={() => onRetry(computer.id)}
              testID={`inbox-refused-${computer.id}`}
            />
          ))}
          {waiting && (
            <SkeletonList
              count={3}
              accessibilityLabel="正在读取 Inbox"
              itemClassName="h-[72px] w-full rounded-card"
              className="gap-3"
            />
          )}
          {view.degraded.map((degraded) => (
            <Degraded
              key={degraded.computer.id}
              degraded={degraded}
              single={inboxes.length === 1}
              disabled={verification.verifying}
              openTerminal={openTerminal}
            />
          ))}
          {!waiting && entries === 0 && view.degraded.length === 0 && view.refused.length === 0 && (
            <EmptyState
              icon="file-tray-outline"
              title={inboxes.length === 0 ? "还没有电脑" : "没有待处理事项"}
              text={
                inboxes.length === 0
                  ? "在电脑上装 Sigo 并登录同一账号，它的 agent 会出现在这里。"
                  : "电脑上的 agent 上报状态后会出现在这里。"
              }
              testID="inbox-none"
            />
          )}
        </Inset>
        <View>
          {[attention, active].map(
            (section) =>
              section &&
              section.rows.length > 0 && (
                <GroupSection key={section.group} section={section} context={context} />
              ),
          )}
          {(done?.rows.length ?? 0) + (idle?.rows.length ?? 0) + view.snoozed.length > 0 && (
            <FoldedRow
              done={done?.rows.length ?? 0}
              idle={idle?.rows.length ?? 0}
              snoozed={view.snoozed.length}
              open={foldedOpen}
              onToggle={() => setFoldedOpen(!foldedOpen)}
            />
          )}
          {foldedOpen && later && (
            <GroupSection
              section={later}
              label="稍后提醒"
              testID="inbox-group-snoozed"
              context={context}
            />
          )}
          {foldedOpen &&
            [done, idle].map(
              (section) =>
                section &&
                section.rows.length > 0 && (
                  <GroupSection key={section.group} section={section} context={context} />
                ),
            )}
        </View>
        <PushRegistration service={service} inboxes={inboxes} />
      </ScrollView>
      {/* 放在 ScrollView 之外：Modal 在 React 树里仍算 Inbox 列表的子节点，列表的 ScrollView
          会把键盘弹起时的第一次点按拿去收键盘，快速回复里的按钮就收不到。 */}
      {replying && (
        <QuickReply
          key={JSON.stringify(replying.request)}
          service={service}
          entry={replying.entry}
          request={replying.request}
          computerName={replyComputer?.name ?? ""}
          now={now}
          onClose={() => setReplying(undefined)}
          onOpenTerminal={() => {
            setReplying(undefined);
            openTerminal(replying.entry.reference, replying.entry.title, placeOf(replying.entry));
          }}
          onMark={(action) => mark(replying.entry, action)}
          onShowInSpaces={() =>
            showInSpaces({
              id: replying.entry.reference.environmentId,
              name: replyComputer?.name ?? "",
            })
          }
        />
      )}
    </>
  );
}

function Degraded({
  degraded: { computer, offline, terminals },
  single,
  disabled,
  openTerminal,
}: {
  degraded: DegradedComputer;
  single: boolean;
  disabled: boolean;
  openTerminal: (reference: TerminalReference, title?: string) => void;
}) {
  return (
    <View style={styles.degraded} testID={`inbox-empty-${computer.id}`}>
      <EmptyState
        icon="file-tray-outline"
        title={`${single ? "这台电脑" : computer.name}的终端还没有上报 agent 状态`}
        text={
          offline
            ? "这台电脑现在离线。"
            : terminals.length
              ? "可以直接打开下面的终端查看。"
              : "现在也没有运行中的终端。"
        }
      />
      {!offline &&
        terminals.map(({ reference, title }) => (
          <Button
            key={reference.coreId + reference.address}
            variant="secondary"
            size="regular"
            full
            accessibilityLabel={`打开终端 ${title}`}
            disabled={disabled}
            onPress={() => openTerminal(reference, title)}
          >
            {title}
          </Button>
        ))}
    </View>
  );
}

/** 为在线的电脑登记加密提醒（每台电脑各自保存这台手机的推送登记）。 */
function PushRegistration({
  service,
  inboxes,
}: {
  service: URL;
  inboxes: readonly ComputerInbox[];
}) {
  const [registering, setRegistering] = useState<AbortController>();
  const [notice, setNotice] = useState("");
  const targets = inboxes.filter(({ connected }) => connected).map(({ computer }) => computer.id);
  useEffect(() => () => registering?.abort(), [registering]);

  async function register() {
    if (registering) return;
    const controller = new AbortController();
    setRegistering(controller);
    setNotice("");
    try {
      const enabled = await registerPushAll(service, targets, controller.signal);
      if (!controller.signal.aborted)
        setNotice(enabled ? `已为 ${targets.length} 台电脑登记加密提醒。` : "此设备未允许通知。");
    } catch {
      if (!controller.signal.aborted) setNotice("无法登记提醒，请检查设备通知设置和网络连接。");
    } finally {
      setRegistering(undefined);
    }
  }

  return (
    <Inset className="mt-6 gap-3">
      <SectionTitle>通知</SectionTitle>
      <Button
        size="regular"
        full
        loading={!!registering}
        disabled={!!registering || targets.length === 0}
        onPress={() => void register()}
      >
        登记加密提醒
      </Button>
      {notice !== "" && (
        <Callout tone="accent" testID="inbox-push-notice">
          {notice}
        </Callout>
      )}
    </Inset>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 120 },
  degraded: { gap: 8 },
});
