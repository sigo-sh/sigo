// 群设置子页共用的 hook（SIGLA-2334）：路由参数、子页跳转、对方展示名。
import { useLocalSearchParams, useRouter } from "expo-router";

import { useDmPeer } from "../../../../platform/social/useDmPeer";

/** 路由参数取单值（expo-router 可能给数组）。 */
export function useRouteParam(name: string): string | null {
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const value = params[name];
  return typeof value === "string" && value !== "" ? value : null;
}

/** 子页跳转：路由表即稿上的 `mobile-group-settings-*` 各板。 */
export function useGroupSettingsNav(groupId: string) {
  const router = useRouter();
  return {
    home: () => router.push({ pathname: "/group-settings/[groupId]", params: { groupId } }),
    profile: () =>
      router.push({ pathname: "/group-settings/[groupId]/profile", params: { groupId } }),
    channels: () =>
      router.push({ pathname: "/group-settings/[groupId]/channels", params: { groupId } }),
    /** `channelId` 省略 = 新建频道。 */
    channel: (channelId?: string) =>
      router.push({
        pathname: "/group-settings/[groupId]/channel",
        params: channelId === undefined ? { groupId } : { groupId, channelId },
      }),
    members: () =>
      router.push({ pathname: "/group-settings/[groupId]/members", params: { groupId } }),
    /** 带上用户名：成员页按用户名前缀搜索定位这一行（列表分页不一定载到他）。 */
    member: (userId: string, username: string | null) =>
      router.push({
        pathname: "/group-settings/[groupId]/member",
        params: username === null ? { groupId, userId } : { groupId, userId, username },
      }),
    invites: () =>
      router.push({ pathname: "/group-settings/[groupId]/invites", params: { groupId } }),
    requests: () =>
      router.push({ pathname: "/group-settings/[groupId]/requests", params: { groupId } }),
    moderation: () =>
      router.push({ pathname: "/group-settings/[groupId]/moderation", params: { groupId } }),
    links: () => router.push({ pathname: "/group-settings/[groupId]/links", params: { groupId } }),
    words: () => router.push({ pathname: "/group-settings/[groupId]/words", params: { groupId } }),
    reports: () =>
      router.push({ pathname: "/group-settings/[groupId]/reports", params: { groupId } }),
    report: (key: string) =>
      router.push({ pathname: "/group-settings/[groupId]/report", params: { groupId, key } }),
    appeal: (appealId: string) =>
      router.push({ pathname: "/group-settings/[groupId]/appeal", params: { groupId, appealId } }),
    profileOf: (userId: string) => router.push({ pathname: "/users/[userId]", params: { userId } }),
    back: () => router.back(),
    /** 退群 / 解散后回 Chats：整段设置栈连同群页一起出栈。 */
    exitGroup: () => router.dismissAll(),
  };
}

/** 成员 / 举报人 / 申诉人的展示名与 `@handle`（没有用户名退回显示名）。 */
export function usePeerHandle(userId: string) {
  const peer = useDmPeer(userId);
  const username = peer.user?.username ?? null;
  return {
    user: peer.user,
    name: peer.name || (username === null ? "" : `@${username}`),
    username,
    handle: username === null ? peer.name : `@${username}`,
  };
}
