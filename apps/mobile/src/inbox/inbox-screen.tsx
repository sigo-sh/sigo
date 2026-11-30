import type {
  InboxEntry,
  InboxMarkAction,
  InboxRequest,
  TerminalReference,
} from "@sigo/terminals/contract";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { markInboxEntry } from "../environment-api.ts";
import { relayConnectionFor } from "../environment/relay.ts";
import { registerPushAll } from "../push-notifications.ts";
import type { TerminalPlace } from "../terminal-link.ts";
import {
  Button,
  Callout,
  EmptyState,
  Inset,
  SectionTitle,
  SkeletonList,
  useHomeTabBottomInset,
} from "../ui/index.ts";
import type { AccountInboxFeed, ComputerInbox } from "./account-inbox-feed.ts";
import { ComputerUnreachable } from "./computer-unreachable.tsx";
import { HandoffCard } from "./inbox-handoff.tsx";
import { InboxHeader } from "./inbox-header.tsx";
import { FoldedRow, GroupSection, InboxRows, type RowContext } from "./inbox-rows.tsx";
import {
  accountInboxView,
  connectionMessage,
  effectiveFilter,
  inboxEntryForReference,
  inboxFallbackForReference,
  isOffline,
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
  const hasEntries = entries > 0 || view.offline.length > 0;
  const later = view.snoozed.length
    ? {
        group: "attention" as const,
        rows: view.snoozed.map((entry) => ({ entry, helpers: [] })),
      }
    : undefined;

  function isConnected(reference: TerminalReference): boolean {
    const status = feed.snapshot().find(({ computer }) => computer.id === reference.environmentId);
    return status !== undefined && !isOffline(status);
  }

  /** 发一次标记；失败时提示，不在本地先改样式（标记以电脑为准）。 */
  function mark(entry: InboxEntry, action: InboxMarkAction, quiet = false) {
    if (!isConnected(entry.reference)) return;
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
    const snapshot = feed.snapshot();
    const status = snapshot.find(({ computer }) => computer.id === reference.environmentId);
    // 首次订阅尚未就绪时，独立核对仍可打开终端；已知失联或撤权则留在 Inbox。
    if (status && (!status.computer.online || status.refused || status.disconnectedAt != null))
      return;
    const entry = inboxEntryForReference(snapshot, reference);
    if (entry) return openTerminal(entry.reference, entry.title, placeOf(entry));
    const fallback = inboxFallbackForReference(snapshot, reference);
    if (fallback) return openTerminal(fallback.reference, fallback.title);
    openTerminal(reference);
  }

  function open(entry: InboxEntry) {
    if (!isConnected(entry.reference)) return;
    // 点开即已读；记不下也照常打开，下次打开再记。
    if (!entry.mark.read) mark(entry, "read", true);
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
    selected,
    isConnected,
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
        {view.offline.map(({ computer, rows, snoozed }) => (
          <View key={computer.id} testID={`inbox-offline-group-${computer.id}`}>
            <Inset className="pb-1 pt-3.5">
              <Text accessibilityRole="header" className="text-body font-semibold text-fg-muted">
                {`${computer.name} · 失联前的状态`}
              </Text>
            </Inset>
            <InboxRows rows={rows} context={context} />
            {snoozed.length > 0 && (
              <GroupSection
                section={{ group: "attention", rows: snoozed }}
                label="失联前的稍后提醒"
                testID={`inbox-offline-snoozed-${computer.id}`}
                context={context}
              />
            )}
            <Inset>
              <Text className="text-label text-fg-subtle">恢复连接后可打开终端并操作。</Text>
            </Inset>
          </View>
        ))}
        <PushRegistration service={service} inboxes={inboxes} />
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
        title={`${single ? "这台电脑" : computer.name}的终端还没有上报 agent 状态`}
        text={terminals.length ? "可以直接打开下面的终端查看。" : "现在也没有运行中的终端。"}
      />
      {terminals.map(({ reference, title }) => (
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
  degraded: { gap: 8 },
});
