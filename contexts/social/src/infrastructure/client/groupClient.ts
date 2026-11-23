// 群聊客户端的线上实现（SIGLA-2289）：HTTP 走 fetch + users 会话 Bearer；分片 WS 的凭据是领来的 60 秒票据，
// 走 `Sec-WebSocket-Protocol: sigla.group-ticket, <ticket>`（不进 URL，免得落日志）。重连与重新领票由连接器负责。
import type { DmMediaSource } from "../../application/ports/dmTransport";
import {
  GroupHttpFailure,
  type GroupHttpPort,
  type GroupMediaPort,
  type GroupSocketFrame,
  type GroupSocketPort,
  type SocialGroupClient,
} from "../../application/ports/groupTransport";
import {
  appendGroupLinkHostEndpoint,
  connectGroupEndpoint,
  createGroupChannelEndpoint,
  createGroupEndpoint,
  createGroupInviteLinkEndpoint,
  decideGroupAppealEndpoint,
  decideGroupJoinRequestEndpoint,
  deleteGroupChannelEndpoint,
  dissolveGroupEndpoint,
  GROUP_SERVER_FRAME_SCHEMAS,
  GROUP_TICKET_WS_PROTOCOL,
  groupAppealsEndpoint,
  groupBansEndpoint,
  groupDirectoryEndpoint,
  groupHeadsEndpoint,
  groupHistoryEndpoint,
  groupIconUploadResponseSchema,
  groupInvitationPrecheckEndpoint,
  groupInviteLinksEndpoint,
  groupInvitePreviewEndpoint,
  groupJoinRequestsEndpoint,
  groupMediaUploadResponseSchema,
  groupMembersEndpoint,
  groupModerationSettingsEndpoint,
  groupPinsEndpoint,
  groupReportsEndpoint,
  GROUPS_API_BASE,
  groupSocketPath,
  groupSpeakersEndpoint,
  groupViewEndpoint,
  inviteGroupMemberEndpoint,
  joinByInviteEndpoint,
  joinGroupEndpoint,
  joinMarketGroupEndpoint,
  leaveGroupEndpoint,
  marketGroupEndpoint,
  marketGroupsEndpoint,
  markSocialSystemNotificationsReadEndpoint,
  moderateGroupMemberEndpoint,
  moderateGroupMessageEndpoint,
  myAppealsEndpoint,
  removeGroupIconEndpoint,
  removeGroupLinkHostEndpoint,
  replaceGroupBlockedTermsEndpoint,
  reportGroupEndpoint,
  reportGroupMessageEndpoint,
  reportGroupUserEndpoint,
  resolveGroupReportEndpoint,
  respondGroupInvitationEndpoint,
  revokeGroupInviteLinkEndpoint,
  searchGroupsEndpoint,
  setGroupMemberRoleEndpoint,
  setGroupRaidModeEndpoint,
  setGroupSlowModeEndpoint,
  socialSystemNotificationsEndpoint,
  submitAppealEndpoint,
  transferGroupOwnerEndpoint,
  updateGroupChannelEndpoint,
  updateGroupEndpoint,
} from "../../contract";
import { groupMediaPath } from "../../domain/group/groupMedia";
import { socialContractClient } from "./contractHttp";
import type { SocialClientOptions, SocialWebSocket } from "./socialClient";

const OPEN = 1;

const GROUP_ENDPOINTS = {
  create: createGroupEndpoint,
  view: groupViewEndpoint,
  update: updateGroupEndpoint,
  join: joinGroupEndpoint,
  leave: leaveGroupEndpoint,
  connect: connectGroupEndpoint,
  heads: groupHeadsEndpoint,
  history: groupHistoryEndpoint,
  pins: groupPinsEndpoint,
  speakers: groupSpeakersEndpoint,
  marketGroup: marketGroupEndpoint,
  marketGroups: marketGroupsEndpoint,
  searchGroups: searchGroupsEndpoint,
  groupDirectory: groupDirectoryEndpoint,
  joinMarketGroup: joinMarketGroupEndpoint,
  moderateMessage: moderateGroupMessageEndpoint,
  moderateMember: moderateGroupMemberEndpoint,
  setSlowMode: setGroupSlowModeEndpoint,
  reportMessage: reportGroupMessageEndpoint,
  reportUser: reportGroupUserEndpoint,
  reportGroup: reportGroupEndpoint,
  reports: groupReportsEndpoint,
  resolveReport: resolveGroupReportEndpoint,
  appeals: myAppealsEndpoint,
  submitAppeal: submitAppealEndpoint,
  groupAppeals: groupAppealsEndpoint,
  decideGroupAppeal: decideGroupAppealEndpoint,
  createInviteLink: createGroupInviteLinkEndpoint,
  inviteLinks: groupInviteLinksEndpoint,
  revokeInviteLink: revokeGroupInviteLinkEndpoint,
  invitePreview: groupInvitePreviewEndpoint,
  joinByInvite: joinByInviteEndpoint,
  joinRequests: groupJoinRequestsEndpoint,
  decideJoinRequest: decideGroupJoinRequestEndpoint,
  systemNotifications: socialSystemNotificationsEndpoint,
  markSystemNotificationsRead: markSocialSystemNotificationsReadEndpoint,
  invitationPrecheck: groupInvitationPrecheckEndpoint,
  inviteMember: inviteGroupMemberEndpoint,
  respondInvitation: respondGroupInvitationEndpoint,
  removeGroupIcon: removeGroupIconEndpoint,
  moderationSettings: groupModerationSettingsEndpoint,
  setRaidMode: setGroupRaidModeEndpoint,
  appendLinkHost: appendGroupLinkHostEndpoint,
  removeLinkHost: removeGroupLinkHostEndpoint,
  replaceBlockedTerms: replaceGroupBlockedTermsEndpoint,
  members: groupMembersEndpoint,
  bans: groupBansEndpoint,
  createChannel: createGroupChannelEndpoint,
  updateChannel: updateGroupChannelEndpoint,
  deleteChannel: deleteGroupChannelEndpoint,
  setMemberRole: setGroupMemberRoleEndpoint,
  transferOwner: transferGroupOwnerEndpoint,
  dissolveGroup: dissolveGroupEndpoint,
} as const;

/** 未登录也能读公开群（SIGLA-2297）：不带 Authorization 就是匿名访客；写路径由服务端回 401。 */
function groupHttp(options: SocialClientOptions): GroupHttpPort {
  const api = socialContractClient(options, GROUP_ENDPOINTS, {
    anonymous: true,
    toError: (status, code) => new GroupHttpFailure(status, code),
  });
  return {
    create: (name, input = {}) => api().create({ name, ...input }),
    view: (groupId) => api().view({ groupId }),
    join: (groupId) => api().join({ groupId }),
    leave: (groupId) => api().leave({ groupId }),
    connect: (groupId) => api().connect({ groupId }),
    heads: () => api().heads(),
    history: (groupId, channelId, before, limit) =>
      api().history({ groupId, channelId, limit, ...(before === null ? {} : { before }) }),
    pins: (groupId, channelId) => api().pins({ groupId, channelId }),
    speakers: (groupId, userIds) => api().speakers({ groupId, ids: userIds.join(",") }),
    marketGroup: (market) => api().marketGroup({ market }),
    marketGroups: (markets) => api().marketGroups({ markets: markets.join(",") }),
    searchGroups: (query) => api().searchGroups({ q: query }),
    groupDirectory: () => api().groupDirectory(),
    joinMarketGroup: (market) => api().joinMarketGroup({ market }),
    moderateMessage: (groupId, channelId, seq, input) =>
      api().moderateMessage({ groupId, channelId, seq, ...input }),
    moderateMember: (groupId, userId, input) => api().moderateMember({ groupId, userId, ...input }),
    setSlowMode: (groupId, channelId, input) => api().setSlowMode({ groupId, channelId, ...input }),
    reportMessage: (groupId, channelId, seq, input) =>
      api().reportMessage({ groupId, channelId, seq, ...input }),
    reportUser: (groupId, userId, input) => api().reportUser({ groupId, userId, ...input }),
    reportGroup: (groupId, input) => api().reportGroup({ groupId, ...input }),
    reports: (groupId, status, limit) => api().reports({ groupId, status, limit }),
    resolveReport: (groupId, reportId, status) =>
      api().resolveReport({ groupId, reportId, status }),
    appeals: (limit) => api().appeals({ limit }),
    submitAppeal: (input) => api().submitAppeal(input),
    groupAppeals: (groupId, status, limit) => api().groupAppeals({ groupId, status, limit }),
    decideGroupAppeal: (groupId, appealId, input) =>
      api().decideGroupAppeal({ groupId, appealId, ...input }),
    createInviteLink: (groupId, input) => api().createInviteLink({ groupId, ...input }),
    inviteLinks: (groupId) => api().inviteLinks({ groupId }),
    revokeInviteLink: (groupId, token) => api().revokeInviteLink({ groupId, token }),
    invitePreview: (token) => api().invitePreview({ token }),
    joinByInvite: (token) => api().joinByInvite({ token }),
    joinRequests: (groupId) => api().joinRequests({ groupId }),
    decideJoinRequest: (groupId, requestId, action) =>
      api().decideJoinRequest({ groupId, requestId, action }),
    systemNotifications: (cursor) => api().systemNotifications(cursor === null ? {} : { cursor }),
    markSystemNotificationsRead: async (notificationIds) => {
      await api().markSystemNotificationsRead(
        notificationIds.length === 0 ? {} : { notificationIds: [...notificationIds] },
      );
    },
    invitationPrecheck: (groupId, userId) => api().invitationPrecheck({ groupId, userId }),
    inviteMember: (groupId, userId) => api().inviteMember({ groupId, userId }),
    respondInvitation: (groupId, invitationId, accept) =>
      api().respondInvitation({ groupId, invitationId, accept }),
    setApprovalRequired: (groupId, approvalRequired) => api().update({ groupId, approvalRequired }),
    updateGroupProfile: (groupId, patch) => api().update({ groupId, ...patch }),
    removeGroupIcon: (groupId) => api().removeGroupIcon({ groupId }),
    moderationSettings: (groupId) => api().moderationSettings({ groupId }),
    setRaidMode: (groupId, input) => api().setRaidMode({ groupId, ...input }),
    appendLinkHost: (groupId, host) => api().appendLinkHost({ groupId, host }),
    replaceBlockedTerms: (groupId, terms) =>
      api().replaceBlockedTerms({ groupId, terms: [...terms] }),
    members: (groupId, input = {}) =>
      api().members({
        groupId,
        ...(input.query === undefined || input.query === "" ? {} : { q: input.query }),
        ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
      }),
    bans: (groupId) => api().bans({ groupId }),
    removeLinkHost: (groupId, host) => api().removeLinkHost({ groupId, host }),
    createChannel: (groupId, input) => api().createChannel({ groupId, ...input }),
    updateChannel: (groupId, channelId, input) =>
      api().updateChannel({ groupId, channelId, ...input }),
    deleteChannel: (groupId, channelId) => api().deleteChannel({ groupId, channelId }),
    renameGroup: (groupId, name) => api().update({ groupId, name }),
    setMemberRole: (groupId, userId, input) => api().setMemberRole({ groupId, userId, ...input }),
    transferOwner: (groupId, userId) => api().transferOwner({ groupId, userId }),
    dissolveGroup: (groupId) => api().dissolveGroup({ groupId }),
  };
}

/** 一帧 JSON → 契约里对应 `type` 的帧（宽松解析）；坏帧 / 不认识的 `type` / 不合契约 → null（丢掉）。 */
function parseGroupFrame(data: string): GroupSocketFrame | null {
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const type = (raw as { type?: unknown }).type;
  if (typeof type !== "string" || !Object.hasOwn(GROUP_SERVER_FRAME_SCHEMAS, type)) return null;
  const parsed =
    GROUP_SERVER_FRAME_SCHEMAS[type as keyof typeof GROUP_SERVER_FRAME_SCHEMAS].safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function groupSocket(options: SocialClientOptions): GroupSocketPort {
  const create =
    options.createWebSocket ??
    ((target: string, protocols: string[]) =>
      new WebSocket(target, protocols) as unknown as SocialWebSocket);
  return {
    open: (groupId, ticket, handlers) => {
      const origin = options.origin().replace(/^http/, "ws").replace(/\/$/, "");
      const socket = create(`${origin}${groupSocketPath(groupId)}`, [
        GROUP_TICKET_WS_PROTOCOL,
        ticket,
      ]);
      let closed = false;
      socket.onopen = handlers.onOpen;
      socket.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        const frame = parseGroupFrame(event.data);
        if (frame !== null) handlers.onFrame(frame);
      };
      socket.onerror = () => undefined;
      socket.onclose = (event?: unknown) => {
        if (closed) return;
        closed = true;
        const code = (event as { code?: unknown } | undefined)?.code;
        handlers.onClose(typeof code === "number" ? code : 1006);
      };
      return {
        send: (data) => {
          if (socket.readyState !== OPEN) return false;
          socket.send(data);
          return true;
        },
        close: () => {
          closed = true;
          socket.onclose = null;
          socket.close();
        },
      };
    },
  };
}

/** RN 的 `URL.createObjectURL` 存在但会抛「Cannot create URL for blob」：以有没有 DOM 判浏览器。 */
function browserObjectUrl(): ((blob: Blob) => string) | null {
  const create = (globalThis.URL as unknown as { createObjectURL?: (blob: Blob) => string })
    .createObjectURL;
  return typeof document !== "undefined" && typeof create === "function"
    ? (blob) => create.call(globalThis.URL, blob)
    : null;
}

function revokeObjectUrl(uri: string): void {
  (globalThis.URL as unknown as { revokeObjectURL?: (value: string) => void }).revokeObjectURL?.(
    uri,
  );
}

/**
 * 群图片（SIGLA-2294）：上传走会话 Bearer；读图——
 *  * web：有签名先免会话 fetch 签名 URL（公开缓存），失败（过期 403 等）回落会话读；都转成 blob URL 给 `<img>`；
 *  * 原生：有签名直接给 expo-image 签名 URL（无头），否则给会话读 URL + Bearer 头。
 */
function groupMedia(options: SocialClientOptions): GroupMediaPort {
  const doFetch = options.fetch ?? ((input, init) => fetch(input, init));
  const base = () => options.origin().replace(/\/$/, "");
  const credential = async () => {
    const token = await options.readAccessToken();
    if (token === null) throw new GroupHttpFailure(401, "SESSION_INVALID");
    return token;
  };
  const withVariant = (url: string, variant: "full" | "thumb") =>
    variant === "thumb" ? `${url}${url.includes("?") ? "&" : "?"}variant=thumb` : url;
  return {
    uploadIcon: async (groupId, input) => {
      const token = await credential();
      const response = await doFetch(
        `${base()}${GROUPS_API_BASE}/${encodeURIComponent(groupId)}/icon`,
        {
          method: "POST",
          body: input.blob,
          headers: { Authorization: `Bearer ${token}`, "Content-Type": input.mime },
        },
      );
      if (response.status === 401) options.onUnauthorized?.();
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new GroupHttpFailure(response.status, body.error ?? "INTERNAL_ERROR");
      }
      return groupIconUploadResponseSchema.parse(await response.json());
    },
    upload: async (groupId, channelId, input) => {
      const token = await credential();
      const query = new URLSearchParams();
      if (input.width !== null) query.set("width", String(input.width));
      if (input.height !== null) query.set("height", String(input.height));
      const qs = query.toString();
      const response = await doFetch(
        `${base()}${GROUPS_API_BASE}/${encodeURIComponent(groupId)}/channels/${encodeURIComponent(channelId)}/media${qs === "" ? "" : `?${qs}`}`,
        {
          method: "POST",
          body: input.blob,
          headers: { Authorization: `Bearer ${token}`, "Content-Type": input.mime },
        },
      );
      if (response.status === 401) options.onUnauthorized?.();
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new GroupHttpFailure(response.status, body.error ?? "INTERNAL_ERROR");
      }
      return groupMediaUploadResponseSchema.parse(await response.json());
    },
    source: async ({
      groupId,
      messageId,
      position,
      variant,
      signedUrl,
    }): Promise<DmMediaSource> => {
      const sessionUrl = withVariant(
        `${base()}${groupMediaPath(groupId, messageId, position)}`,
        variant,
      );
      const signed = signedUrl === null ? null : withVariant(`${base()}${signedUrl}`, variant);
      const objectUrl = browserObjectUrl();
      if (objectUrl === null) {
        if (signed !== null) return { uri: signed, headers: {} };
        return { uri: sessionUrl, headers: { Authorization: `Bearer ${await credential()}` } };
      }
      const asBlob = async (response: Response): Promise<DmMediaSource> => {
        const uri = objectUrl(await response.blob());
        return { uri, headers: {}, release: () => revokeObjectUrl(uri) };
      };
      if (signed !== null) {
        const response = await doFetch(signed).catch(() => null);
        if (response?.ok) return asBlob(response);
      }
      const response = await doFetch(sessionUrl, {
        headers: { Authorization: `Bearer ${await credential()}` },
      });
      if (response.status === 401) options.onUnauthorized?.();
      if (!response.ok) throw new GroupHttpFailure(response.status, "MEDIA_NOT_FOUND");
      return asBlob(response);
    },
  };
}

export function createSocialGroupClient(options: SocialClientOptions): SocialGroupClient {
  return { http: groupHttp(options), socket: groupSocket(options), media: groupMedia(options) };
}
