// 社交的「运行时注入」端口与 slot（ADR-0135 / ADR-0237 / ADR-0252 / ADR-0365）：壳在装配根绑定一次。
// 私信客户端（HTTP + 两条 WS）由壳按平台注入；收件箱连接器按登录用户各一份（换账户不串列表）。
// 本地加密副本端口（ADR-0230 / ADR-0252 第 17 条 / ADR-0365 §3）同样由壳注入：私信与群频道按来源各绑一份，
// 待发送队列随它落盘，杀进程后续发；登出 / 切号由 store 的 owner 观察一次清全部来源。
import { bindConversationReplica, type ConversationReplicaPort } from "@sigla/conversation-store";
import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { SocialDmClient } from "../application/ports/dmTransport";
import type { SocialGroupClient } from "../application/ports/groupTransport";
import type { ChannelMessageView } from "../domain/value-objects/channelSyncProtocol";
import type { GroupMessageView, GroupView } from "../domain/value-objects/groupProtocol";
import type { GroupSpeakerPositionReader } from "../infrastructure/hl/groupSpeakerPositions";
import {
  createGroupChannelConnector,
  type GroupChannelConnector,
} from "./group/GroupChannelConnector";
import {
  createSocialInboxConnector,
  type SocialInboxConnector,
} from "./inbox/SocialInboxConnector";

/** 群资料快照的落盘端口（离线门，SIG-246）：`owner × groupId` 一份，只作展示，从不参与判定。 */
export interface GroupViewSnapshotPort {
  readonly read: (owner: string, groupId: string) => Promise<GroupView | null>;
  readonly write: (owner: string, groupId: string, view: GroupView) => Promise<void>;
}

export interface SocialRuntimeDeps {
  /** null = 壳未接私信：入口隐藏、列表为空。 */
  readonly dm: SocialDmClient | null;
  /** 私信会话的[[本地副本]]（含待发送队列）：null = 不落盘（仅内存）。 */
  readonly replica: ConversationReplicaPort<ChannelMessageView> | null;
  /** 群频道的[[本地副本]]（ADR-0365 §3，按来源与私信分开绑）：省略 / null = 不落盘（仅内存）。 */
  readonly groupReplica?: ConversationReplicaPort<GroupMessageView> | null;
  /** 群聊客户端（HTTP + 分片 WS，SIGLA-2289）；null = 壳未接群聊。 */
  readonly groups: SocialGroupClient | null;
  /** 发言者持仓读器（HL 直连 + 60 秒缓存，SIGLA-2295）；省略 / null = 不显示持仓徽章。 */
  readonly speakerPositions?: GroupSpeakerPositionReader | null;
  /** 群资料快照（离线门，SIG-246）：省略 / null = 断网时只到错误门。 */
  readonly groupViewSnapshot?: GroupViewSnapshotPort | null;
}

export interface SocialRuntime {
  readonly dm: SocialDmClient | null;
  readonly groups: SocialGroupClient | null;
  /** 发言者持仓读器（SIGLA-2295）：群徽章按它读 HL；null = 壳未接。 */
  readonly speakerPositions: GroupSpeakerPositionReader | null;
  /** 群资料快照（离线门）：视图拉不到时读上次成功的群视图；null = 不落盘。 */
  readonly groupViewSnapshot: GroupViewSnapshotPort | null;
  /** 某用户看某个群的连接器（懒建、按 user_id × 群缓存，换账户不串）；没有群聊客户端 → null。 */
  readonly groupConnectorFor: (userId: string, groupId: string) => GroupChannelConnector | null;
  /** 某用户的收件箱连接器（懒建、按 user_id 缓存）；没有私信客户端 → null。 */
  readonly inboxFor: (userId: string) => SocialInboxConnector | null;
}

export function createSocialRuntime(deps: SocialRuntimeDeps): SocialRuntime {
  // 副本端口按来源注册一次（`conversationStoreFor` 建 store 时现读）：私信与群频道与 Bot 线程的 `bot` 来源并列。
  bindConversationReplica("dm", deps.replica);
  bindConversationReplica("group", deps.groupReplica ?? null);
  const inboxes = new Map<string, SocialInboxConnector>();
  const groupConnectors = new Map<string, GroupChannelConnector>();
  const inboxFor = (userId: string): SocialInboxConnector | null => {
    if (deps.dm === null) return null;
    const existing = inboxes.get(userId);
    if (existing !== undefined) return existing;
    const created = createSocialInboxConnector(deps.dm.inbox, userId);
    inboxes.set(userId, created);
    return created;
  };
  return {
    dm: deps.dm,
    groups: deps.groups,
    speakerPositions: deps.speakerPositions ?? null,
    groupViewSnapshot: deps.groupViewSnapshot ?? null,
    groupConnectorFor: (userId, groupId) => {
      if (deps.groups === null) return null;
      const key = `${userId}:${groupId}`;
      const existing = groupConnectors.get(key);
      if (existing !== undefined) return existing;
      // 群已读游标在本人收件箱 DO（ADR-0281 §3）：连接器只转手，节流与传输都在收件箱连接器里。
      // 访客（未登录）没有收件箱：不上报。
      const created = createGroupChannelConnector({
        client: deps.groups,
        groupId,
        ...(userId === "guest" || deps.dm === null
          ? {}
          : {
              markRead: (channelId, seq) =>
                inboxFor(userId)?.markGroupRead(groupId, channelId, seq),
            }),
      });
      groupConnectors.set(key, created);
      return created;
    },
    inboxFor,
  };
}

/** label 与两壳 deps 记录的键同名 `social`（`bindRuntimes` 按键名对齐）。 */
export const socialRuntimeSlot = createRuntimeSlot<SocialRuntime>("social");

export function useSocialRuntime(): SocialRuntime {
  return useRuntime(socialRuntimeSlot);
}
