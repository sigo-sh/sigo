/**
 * 私信的 OS 系统通知（桌面壳，SIGLA-2143 / ADR-0252 §9）：收件箱 WS 推来对方的新消息就弹「名字 + 预览」（预览关了
 * 正文换成「New message」，与手机推送同口径）；任一设备读过（`readSeq` 追上 `lastSeq`）就撤掉这条——桌面通知是本地
 * 生成的，撤销是确定性的。每会话一条（`id` = 会话 ID，新的替换旧的）；App 图标角标 = Chats 角标同一个数。
 * 消息请求不弹（与 dm_request 默认关一致）；静音会话不弹（同一条 `planDmPush` 规则）。web 壳 = 无操作。
 * 群里被 @ / 被回复（SIGLA-2293，PRD §F）：收件箱 WS 推来带提及的群条目就弹「群名 + 谁 @ 了你」，读过（提及从条目里消失）
 * 即撤；通知级别 none / 限时静音 / 归档不弹（与服务端推送同一条 `groupMentionPushDue` 规则）。
 */
import { useEffect, useRef, type JSX } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { conversationBadgeCount } from "@sigla/conversation-store";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useDmInbox,
  useDmSession,
  useSocialSettings,
  type GroupInboxEntryView,
  type GroupInboxMentionView,
  type InboxEntryView,
} from "@sigla/social";
import {
  groupMentionPushDue,
  isInboxEntryMuted,
  planDmPush,
  readAdvanced,
} from "@sigla/social/shell";

import { useBotOwnerSession } from "@/platform/bot/useBotOwnerSession";
import { useConversationList } from "@/platform/conversation/useConversationList";
import { shellAdapter, type SystemNotifications } from "@/platform/shell-adapter/shellAdapter";
import { useDmPeer } from "@/platform/social/useDmPeer";

/** 第一次看到一行时，最后一条消息在这么久之内才算「刚到」（冷启动的旧未读不补弹）。 */
const FRESH_MS = 60_000;

export function DmSystemNotifications(): JSX.Element | null {
  const notifications = shellAdapter().systemNotifications;
  return notifications ? <ShellDmSystemNotifications notifications={notifications} /> : null;
}

function ShellDmSystemNotifications({
  notifications,
}: {
  readonly notifications: SystemNotifications;
}): JSX.Element | null {
  const session = useDmSession();
  const inbox = useDmInbox(session, ACTIVE_MARKET_DATA_DEMAND);
  const { settings } = useSocialSettings(session);
  const { session: owner } = useBotOwnerSession();
  const list = useConversationList(owner, ACTIVE_MARKET_DATA_DEMAND);
  const badge = conversationBadgeCount(list.conversations);
  const settled = owner != null && !list.isLoading;
  // 外部系统同步：Dock 角标。
  useEffect(() => {
    if (settled) notifications.setBadgeCount(badge);
  }, [notifications, settled, badge]);
  if (session === null) return null;
  return (
    <>
      {inbox.primary.map((entry) => (
        <DmConversationNotifier
          key={entry.conversationId}
          entry={entry}
          selfId={session.userId}
          showPreview={settings?.dmPushPreview ?? true}
          notifications={notifications}
        />
      ))}
      {inbox.groups.map((entry) =>
        entry.mentions.map((mention) => (
          <GroupMentionNotifier
            key={`${entry.groupId}:${mention.messageId}`}
            entry={entry}
            mention={mention}
            showPreview={settings?.dmPushPreview ?? true}
            notifications={notifications}
          />
        )),
      )}
    </>
  );
}

/**
 * 一条还没读到的提及 = 一个挂载周期：挂上时若「刚到」且此刻该推就弹一次，卸载（读过 / 退群 / 登出）就撤掉。
 * 冷启动时收件箱里的旧提及不补弹（同私信的 FRESH_MS 口径）。
 */
function GroupMentionNotifier({
  entry,
  mention,
  showPreview,
  notifications,
}: {
  readonly entry: GroupInboxEntryView;
  readonly mention: GroupInboxMentionView;
  readonly showPreview: boolean;
  readonly notifications: SystemNotifications;
}): null {
  const { i18n } = useLingui();
  const sender = useDmPeer(mention.senderId);
  const shown = useRef(false);
  const id = mention.messageId;
  useEffect(() => () => notifications.dismiss(id), [notifications, id]);
  // 外部系统同步：系统通知中心。名字到了才弹（不先弹一条没有发送者的）。
  useEffect(() => {
    if (shown.current || sender.name === "") return;
    const now = Date.now();
    if (now - Date.parse(mention.at) >= FRESH_MS || !groupMentionPushDue(entry, mention, now))
      return;
    shown.current = true;
    const name = sender.name;
    const body =
      showPreview && mention.preview !== null
        ? `${name}: ${mention.preview}`
        : mention.kind === "reply"
          ? i18n._(msg({ message: `${ph({ name })} replied to you` }))
          : i18n._(msg({ message: `${ph({ name })} mentioned you` }));
    notifications.show({
      title: entry.name,
      body,
      route: `/groups/${entry.groupId}`,
      id,
      silent: false,
    });
  }, [entry, mention, sender.name, showPreview, notifications, id, i18n]);
  return null;
}

function DmConversationNotifier({
  entry,
  selfId,
  showPreview,
  notifications,
}: {
  readonly entry: InboxEntryView;
  readonly selfId: string;
  readonly showPreview: boolean;
  readonly notifications: SystemNotifications;
}): null {
  const { t } = useLingui();
  const peer = useDmPeer(entry.peerId ?? "");
  const previous = useRef<InboxEntryView | undefined>(undefined);
  /** 该弹但对方名字还没取到（新会话的第一条）：等名字到了再弹，不先弹一条标题是产品名的。 */
  const pending = useRef(false);
  const title = peer.name;
  const fallbackBody = t`New message`;
  // 行离开主列表（静音 / 隐藏 / 分区变了 / 登出）就撤掉它已弹的通知，不留孤儿。顺带清掉判定记忆：
  // 开发态 StrictMode 会把挂载 effect 先撤再跑一遍，清了之后第二遍按「刚到」重新判，第一条不会被这次撤掉吞掉。
  const conversationId = entry.conversationId;
  useEffect(
    () => () => {
      previous.current = undefined;
      pending.current = false;
      notifications.dismiss(conversationId);
    },
    [notifications, conversationId],
  );
  // 外部系统同步：系统通知中心。行快照变了才判（预览开关变了不会再弹：planDmPush 只认 lastSeq 前进）。
  useEffect(() => {
    const before = previous.current;
    previous.current = entry;
    const now = Date.now();
    const fresh =
      before !== undefined ||
      (entry.lastMessageAt !== null && now - Date.parse(entry.lastMessageAt) < FRESH_MS);
    // 静音看两头：变更前的行（与服务端同一条规则）与这一帧的行（静音与新消息同一帧到）。
    if (
      fresh &&
      !isInboxEntryMuted(entry, now) &&
      planDmPush(before ?? null, entry, selfId, now)?.kind === "dm"
    )
      pending.current = true;
    else if (
      before !== undefined &&
      readAdvanced(before, entry) &&
      entry.readSeq >= entry.lastSeq
    ) {
      pending.current = false;
      notifications.dismiss(entry.conversationId);
    }
    if (!pending.current || title === "" || !entry.peerId) return;
    pending.current = false;
    notifications.show({
      title,
      body: showPreview && entry.preview ? entry.preview : fallbackBody,
      route: `/messages/${entry.peerId}`,
      id: entry.conversationId,
      silent: false,
    });
  }, [entry, selfId, title, showPreview, fallbackBody, notifications]);
  return null;
}
