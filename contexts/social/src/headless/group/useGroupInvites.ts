// 私密群管理（ADR-0278 §7，SIGLA-2307）：邀请链接、待审批入群申请、发 / 收回群邀请。全部走群 HTTP 端口；
// 群的成员关系与邀请行由群 DO 经 outbox 投给本人收件箱，列表随收件箱 WS 更新。壳只做表单与展示。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type {
  GroupInvitationPrecheck,
  GroupInvitationView,
  GroupInviteJoinResponse,
  GroupInviteLinkCreateInput,
  GroupInviteLinkView,
  GroupInvitePreview,
  GroupJoinRequestView,
} from "../../domain/value-objects/groupProtocol";
import { useSocialRuntime } from "../socialRuntime";

export function groupInviteLinksKey(groupId: string) {
  return ["group-invite-links", groupId] as const;
}

export function groupJoinRequestsKey(groupId: string) {
  return ["group-join-requests", groupId] as const;
}

/** 管理面板：链接列表 + 待审批申请（staff 才拉；非 staff 服务端回 403，查询静默失败即可）。 */
export function useGroupInviteAdmin(
  groupId: string,
  enabled: boolean,
): {
  readonly links: readonly GroupInviteLinkView[];
  readonly requests: readonly GroupJoinRequestView[];
  readonly isLoading: boolean;
  readonly createLink: (input: GroupInviteLinkCreateInput) => Promise<boolean>;
  readonly revokeLink: (token: string) => Promise<boolean>;
  readonly decide: (requestId: string, action: "approve" | "reject") => Promise<boolean>;
  readonly setApprovalRequired: (value: boolean) => Promise<boolean>;
  readonly invite: (userId: string) => Promise<GroupInvitationView | null>;
  /** 邀请前预检（SIGLA-2329）：选人时就告诉成员「对方不接受邀请 / 已在群里 / 已邀请过」。读失败 = null。 */
  readonly precheckInvite: (userId: string) => Promise<GroupInvitationPrecheck | null>;
} {
  const runtime = useSocialRuntime();
  const groups = runtime.groups;
  const client = useQueryClient();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 群聊客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const links = useQuery({
    queryKey: groupInviteLinksKey(groupId),
    queryFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.inviteLinks(groupId);
    },
    enabled: groups !== null && enabled && groupId !== "",
    retry: false,
    staleTime: 10_000,
  });
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 同上：runtime 实例不进 key。
  const requests = useQuery({
    queryKey: groupJoinRequestsKey(groupId),
    queryFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.joinRequests(groupId);
    },
    enabled: groups !== null && enabled && groupId !== "",
    retry: false,
    staleTime: 10_000,
  });
  const invalidate = () => {
    void client.invalidateQueries({ queryKey: groupInviteLinksKey(groupId) });
    void client.invalidateQueries({ queryKey: groupJoinRequestsKey(groupId) });
  };
  const create = useMutation({
    mutationFn: (input: GroupInviteLinkCreateInput) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.createInviteLink(groupId, input);
    },
  });
  const revoke = useMutation({
    mutationFn: (token: string) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.revokeInviteLink(groupId, token);
    },
  });
  const decide = useMutation({
    mutationFn: (input: { requestId: string; action: "approve" | "reject" }) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.decideJoinRequest(groupId, input.requestId, input.action);
    },
  });
  const approval = useMutation({
    mutationFn: (value: boolean) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.setApprovalRequired(groupId, value);
    },
  });
  const invite = useMutation({
    mutationFn: (userId: string) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.inviteMember(groupId, userId);
    },
  });
  return {
    links: links.data ?? [],
    requests: requests.data ?? [],
    isLoading: links.isLoading || requests.isLoading,
    createLink: async (input) => {
      try {
        await create.mutateAsync(input);
        invalidate();
        return true;
      } catch {
        return false;
      }
    },
    revokeLink: async (token) => {
      try {
        await revoke.mutateAsync(token);
        invalidate();
        return true;
      } catch {
        return false;
      }
    },
    decide: async (requestId, action) => {
      try {
        await decide.mutateAsync({ requestId, action });
        invalidate();
        return true;
      } catch {
        return false;
      }
    },
    setApprovalRequired: async (value) => {
      try {
        await approval.mutateAsync(value);
        void client.invalidateQueries({ queryKey: ["group-view"] });
        return true;
      } catch {
        return false;
      }
    },
    invite: async (userId) => {
      try {
        return await invite.mutateAsync(userId);
      } catch {
        return null;
      }
    },
    precheckInvite: async (userId) => {
      if (groups === null) return null;
      try {
        return await groups.http.invitationPrecheck(groupId, userId);
      } catch {
        return null;
      }
    },
  };
}

/** 邀请链接落地页：预览（非成员可读）+ 接受进群。 */
export function useGroupInviteLink(token: string): {
  readonly preview: GroupInvitePreview | null;
  readonly isLoading: boolean;
  readonly join: () => Promise<GroupInviteJoinResponse | null>;
} {
  const { groups } = useSocialRuntime();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 同上：runtime 实例不进 key。
  const preview = useQuery({
    queryKey: ["group-invite-preview", token],
    queryFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.invitePreview(token);
    },
    enabled: groups !== null && token !== "",
    retry: false,
  });
  const join = useMutation({
    mutationFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.joinByInvite(token);
    },
  });
  return {
    preview: preview.data ?? null,
    isLoading: preview.isLoading,
    join: async () => {
      try {
        return await join.mutateAsync();
      } catch {
        return null;
      }
    },
  };
}

/** Requests 分区接受 / 拒绝群邀请（接受即入群，失败回 null）。 */
export function useRespondGroupInvitation(): (
  groupId: string,
  invitationId: string,
  accept: boolean,
) => Promise<boolean> {
  const { groups } = useSocialRuntime();
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: (input: { groupId: string; invitationId: string; accept: boolean }) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.respondInvitation(input.groupId, input.invitationId, input.accept);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["group-view"] });
    },
  });
  return async (groupId, invitationId, accept) => {
    try {
      await mutation.mutateAsync({ groupId, invitationId, accept });
      return true;
    } catch {
      return false;
    }
  };
}
