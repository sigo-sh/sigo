/** 运营台用户与群的数据入口（SIGLA-2313 → 照稿还原 SIGLA-2345）：查询、详情、撤权、标识、取缔、任命。 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { opsApi, type OpsLabelInput, type ReportReason } from "../../platform/opsApi";

export type GroupSearchBy = "market" | "key" | "id";

/** 用户查询（提交即查一次，精确匹配）。 */
export function useUserLookup() {
  return useMutation({ mutationFn: (query: string) => opsApi.users(query), retry: false });
}

export function useUserDetail(userId: string | null) {
  return useQuery({
    queryKey: ["ops", "user", userId],
    queryFn: () => opsApi.user(userId ?? ""),
    enabled: userId !== null,
    retry: false,
  });
}

export type SuspensionInput =
  | {
      suspended: true;
      reason: ReportReason;
      note: string;
      durationSeconds: number | null;
    }
  | { suspended: false; note: string };

export function useSocialSuspension(userId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: SuspensionInput) => opsApi.suspendUser(userId, input),
    onSuccess: () => client.invalidateQueries({ queryKey: ["ops", "user", userId] }),
    retry: false,
  });
}

export function useGroupSearch(by: GroupSearchBy, query: string) {
  return useQuery({
    queryKey: ["ops", "groups", by, query],
    queryFn: () => opsApi.groups(by, query),
    enabled: query.trim() !== "",
    retry: false,
  });
}

export function useGroupDetail(groupId: string) {
  return useQuery({
    queryKey: ["ops", "group", groupId],
    queryFn: () => opsApi.group(groupId),
    retry: false,
  });
}

export function useVirtualGroup(groupKey: string) {
  return useQuery({
    queryKey: ["ops", "group-key", groupKey],
    queryFn: () => opsApi.groupByKey(groupKey),
    retry: false,
  });
}

/** 群详情上的写动作；成功后刷新详情与查询结果。 */
export function useGroupActions(groupId: string) {
  const client = useQueryClient();
  const invalidate = async () => {
    await client.invalidateQueries({ queryKey: ["ops", "group", groupId] });
    await client.invalidateQueries({ queryKey: ["ops", "groups"] });
  };
  const label = useMutation({
    mutationFn: (input: OpsLabelInput) => opsApi.setGroupLabel(groupId, input),
    onSuccess: invalidate,
    retry: false,
  });
  const takeDown = useMutation({
    mutationFn: (input: { reason: ReportReason; note: string }) =>
      opsApi.takeDownGroup(groupId, input.reason, input.note),
    onSuccess: invalidate,
    retry: false,
  });
  const undoTakedown = useMutation({
    mutationFn: (note: string) => opsApi.undoTakedown(groupId, note),
    onSuccess: invalidate,
    retry: false,
  });
  const moderator = useMutation({
    mutationFn: (input: { user: string; role: "moderator" | "member"; note: string }) =>
      opsApi.setModerator(groupId, input),
    onSuccess: invalidate,
    retry: false,
  });
  return { label, takeDown, undoTakedown, moderator };
}

/** 虚群上挂 / 摘标识：服务端先落地再执行，返回落地后的 groupId。 */
export function useVirtualGroupLabel(groupKey: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: OpsLabelInput) => opsApi.setVirtualGroupLabel(groupKey, input),
    onSuccess: async () => {
      await client.invalidateQueries({
        queryKey: ["ops", "group-key", groupKey],
      });
      await client.invalidateQueries({ queryKey: ["ops", "groups"] });
    },
    retry: false,
  });
}
