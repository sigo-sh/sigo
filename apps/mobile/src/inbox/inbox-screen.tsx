import type {
  InboxEntry,
  InboxMarkAction,
  InboxRequest,
  TerminalReference,
} from "@sigo/terminals/contract";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";

import { markInboxEntry } from "../environment-api.ts";
import { relayConnectionFor } from "../environment/relay.ts";
import type { TerminalPlace } from "../terminal-link.ts";
import {
  Button,
  Callout,
  EmptyState,
  Inset,
  SkeletonList,
  useHomeTabBottomInset,
} from "../ui/index.ts";
import type { AccountInboxFeed, ComputerInbox } from "./account-inbox-feed.ts";
import { ComputerUnreachable } from "./computer-unreachable.tsx";
import { HandoffCard } from "./inbox-handoff.tsx";
import { InboxHeader } from "./inbox-header.tsx";
import { InboxPushRegistration } from "./inbox-push-registration.tsx";
import type { RowContext } from "./inbox-rows.tsx";
import { InboxSections } from "./inbox-sections.tsx";
import {
  accountInboxView,
  connectionMessage,
  effectiveFilter,
  inboxEntryForReference,
  inboxFallbackForReference,
  terminalPlace,
  type ComputerFilter,
  type DegradedComputer,
} from "./inbox-view.ts";
import { QuickReply } from "./quick-reply.tsx";
import { useVerification, type InboxVerification } from "./use-inbox-verification.ts";

export { useVerification, type InboxVerification } from "./use-inbox-verification.ts";

// 手机 Inbox 标签（IOSInbox / AndroidInbox）：在线条目按 agent 状态合并，离线条目按电脑显示失联前的状态；
// 顶部按电脑筛选。点按推送或 blocked 条目时先向那台电脑核对请求，仍有效才进终端。
// 已读、稍后提醒存在各自那台电脑上（Inbox 标记），所有受信设备一致；这里只发标记，结果经 Inbox 流回来。

function sameTerminal(a: TerminalReference, b: TerminalReference) {
  return a.environmentId === b.environmentId && a.coreId === b.coreId && a.address === b.address;
}

/**
 * 宽窗口（iPad 双栏）里在右栏内联打开的快速回复：条目、请求和菜单动作都由 Inbox 交出去，
 * 右栏照手机的快速回复渲染（同一套核对、过期页和接管确认），只是不弹页。
 */
export interface InlineQuickReply {
  feed: AccountInboxFeed;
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

export function InboxScreen({
  service,
  inboxes,
  feed,
  onRetry,
  initialVerification,
  selected,
  sidebar = false,
  onInlineReply,
  openTerminal,
  showInSpaces,
  onSettings,
}: {
  service: URL;
  inboxes: readonly ComputerInbox[];
  feed: AccountInboxFeed;
  onRetry: (environmentId: string) => void;
  initialVerification?: InboxVerification | undefined;
  /** 宽窗口侧栏里高亮的条目（右栏正在看的终端）。 */
  selected?: TerminalReference | undefined;
  sidebar?: boolean;
  /** 给出时（宽窗口）长按快速回复交给右栏内联打开，不弹页。 */
  onInlineReply?: ((reply: InlineQuickReply) => void) | undefined;
  /** `title`：点开条目时已知的终端标题；`place`：真实工作目录与电脑名，页头副标题用。 */
  openTerminal: (reference: TerminalReference, title?: string, place?: TerminalPlace) => void;
  /** 快速回复菜单「在 Space 中显示」：切到 Spaces 并打开这台电脑。 */
  showInSpaces: (computer: { id: string; name: string }) => void;
  /** 顶栏右上角齿轮。 */
  onSettings: () => void;
}) {
  const tabInset = useHomeTabBottomInset();
  const [chosen, setFilter] = useState<ComputerFilter>({ kind: "all" });
  /** 打开的快速回复：长按等你处理条目，或从推送带来的请求（条目是同一终端现在的那条）。 */
  const [replying, setReplying] = useState<{ entry: InboxEntry; request: InboxRequest }>();
  /** 推送要打开快速回复页，等那台电脑的 Inbox 到了再找条目。 */
  const [pendingReply, setPendingReply] = useState(
    initialVerification?.reply ? initialVerification : undefined,
  );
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
  const { handoff } = view;
  const entries =
    view.sections.reduce((count, { rows }) => count + rows.length, 0) + view.snoozed.length;
  const hasEntries = entries > 0 || view.offline.length > 0;
  function isConnected(reference: TerminalReference): boolean {
    return !!feed.connectionToken(reference.environmentId);
  }

  /** 发一次标记；失败时提示，不在本地先改样式（标记以电脑为准）。 */
  function mark(entry: InboxEntry, action: InboxMarkAction, quiet = false) {
    const token = feed.connectionToken(entry.reference.environmentId);
    if (!token) return;
    setMarkFailed(false);
    markInboxEntry(
      relayConnectionFor(service, entry.reference.environmentId),
      entry,
      action,
      AbortSignal.timeout(15_000),
      () => feed.connectionToken(entry.reference.environmentId) === token,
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
    const snapshot = feed.snapshot();
    const status = snapshot.find(({ computer }) => computer.id === reference.environmentId);
    // 首次订阅尚未就绪时，独立核对仍可打开终端；已知失联或撤权则留在 Inbox。
    if (status && (!status.computer.online || status.refused || status.failure)) return;
    const entry = inboxEntryForReference(snapshot, reference);
    if (entry) return openTerminal(entry.reference, entry.title, placeOf(entry));
    const fallback = inboxFallbackForReference(snapshot, reference);
    if (fallback) return openTerminal(fallback.reference, fallback.title);
    openTerminal(reference);
  }

  function open(entry: InboxEntry) {
    if (!isConnected(entry.reference)) return;
    // 点开即已读；记不下也照常打开，下次打开再记。
    if (!entry.mark.read && entry.group !== "done") mark(entry, "read", true);
    if (entry.state !== "blocked") {
      // 用户已经改看别的终端：取消在途核对，迟到的结果不能再切走导航（SIGO-202 A5）。
      verification.cancel();
      return openTerminal(entry.reference, entry.title, placeOf(entry));
    }
    verification.verify({
      environmentId: entry.reference.environmentId,
      target: entry.request ? { request: entry.request } : { terminal: entry.reference },
    });
  }

  function openDirect(entry: InboxEntry) {
    if (!isConnected(entry.reference)) return;
    verification.cancel();
    openTerminal(entry.reference, entry.title, placeOf(entry));
  }

  function quickReply(entry: InboxEntry) {
    if (!entry.request || !isConnected(entry.reference)) return;
    verification.cancel();
    if (!onInlineReply) return setReplying({ entry, request: entry.request });
    const computer = view.computers.get(entry.reference.environmentId);
    onInlineReply({
      feed,
      entry,
      request: entry.request,
      computerName: computer?.name ?? "",
      onMark: (action) => mark(entry, action),
      onShowInSpaces: () =>
        showInSpaces({ id: entry.reference.environmentId, name: computer?.name ?? "" }),
    });
  }

  function showEntryInSpaces(entry: InboxEntry) {
    verification.cancel();
    const computer = view.computers.get(entry.reference.environmentId);
    showInSpaces({ id: entry.reference.environmentId, name: computer?.name ?? "" });
  }

  const context: RowContext = {
    service,
    computers: view.computers,
    now,
    disabled: verification.verifying,
    sidebar,
    selected,
    connectionToken: (reference) => feed.connectionToken(reference.environmentId),
    onOpen: open,
    onOpenTerminal: openDirect,
    onMark: mark,
    onQuickReply: quickReply,
    onShowInSpaces: showEntryInSpaces,
  };
  const replyComputer = replying && view.computers.get(replying.entry.reference.environmentId);
  const waiting = !hasEntries && view.degraded.length === 0 && view.loading > 0;
  return (
    <>
      <ScrollView contentContainerStyle={{ paddingBottom: tabInset + 24 }} testID="inbox-screen">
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
              Could not save mark. Please try again.
            </Callout>
          )}
          {verification.verifying && (
            <SkeletonList
              count={1}
              accessibilityLabel="Verifying request"
              itemClassName="h-[52px] w-full rounded-card"
            />
          )}
          {view.unreachable.map((status) => (
            <ComputerUnreachable
              key={status.computer.id}
              name={status.computer.name}
              reason={connectionMessage(status, now)}
              onRetry={() => onRetry(status.computer.id)}
              testID={`inbox-offline-${status.computer.id}`}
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
              accessibilityLabel="Loading Inbox"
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
              openTerminal={(reference, title) => {
                if (isConnected(reference)) openTerminal(reference, title);
              }}
            />
          ))}
          {!waiting &&
            !hasEntries &&
            view.degraded.length === 0 &&
            view.refused.length === 0 &&
            view.unreachable.length === 0 && (
              <EmptyState
                icon="file-tray-outline"
                title={inboxes.length === 0 ? "No computers yet" : "Inbox is clear"}
                text={
                  inboxes.length === 0
                    ? "Install Sigo on a computer and sign in with the same account to see its agents here."
                    : "Agents reporting status on your computers will appear here."
                }
                testID="inbox-none"
              />
            )}
        </Inset>
        <InboxSections view={view} context={context} />
        <InboxPushRegistration service={service} inboxes={inboxes} />
      </ScrollView>
      {/* 放在 ScrollView 之外：Modal 在 React 树里仍算 Inbox 列表的子节点，列表的 ScrollView
          会把键盘弹起时的第一次点按拿去收键盘，快速回复里的按钮就收不到。 */}
      {replying && (
        <QuickReply
          key={JSON.stringify(replying.request)}
          service={service}
          feed={feed}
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
  degraded: { computer, terminals },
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
        title={`No agent status reported from ${single ? "this computer" : computer.name}`}
        text={
          terminals.length
            ? "You can open any running terminal below directly."
            : "No terminals are currently running."
        }
      />
      {terminals.map(({ reference, title }) => (
        <Button
          key={reference.coreId + reference.address}
          variant="secondary"
          size="regular"
          full
          accessibilityLabel={`Open terminal ${title}`}
          disabled={disabled}
          onPress={() => openTerminal(reference, title)}
        >
          {title}
        </Button>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  degraded: { gap: 8 },
});
