/**
 * 运营台会话状态（SIG-262，ADR-0369 §3 / §4）：React Query 的 `auth/me` 查询 + 登出 mutation。
 * 401 = 未登录 / 会话过期；403 `OPERATOR_DENIED` = 目录里已停用（显示无权限页，不跳登录）。
 */
import { useMutation, useQuery } from "@tanstack/react-query";

import { opsAuthApi, opsErrorCode, type OpsMeWire } from "./opsApi";
import { OPS_SESSION_KEY, opsQueryClient } from "./opsQueryClient";

export type OpsSession =
  | { readonly kind: "operator"; readonly operator: OpsMeWire }
  | { readonly kind: "anonymous" }
  | { readonly kind: "denied"; readonly code: string };

export async function loadOpsSession(): Promise<OpsSession> {
  try {
    return { kind: "operator", operator: await opsAuthApi.me() };
  } catch (error) {
    const code = opsErrorCode(error);
    return code === "UNAUTHORIZED" ? { kind: "anonymous" } : { kind: "denied", code };
  }
}

export function useOpsSession() {
  return useQuery({ queryKey: OPS_SESSION_KEY, queryFn: loadOpsSession });
}

/** 登出后清缓存并回登录页；会话已失效也照走（logout 端点幂等）。 */
export function useSignOut() {
  return useMutation({
    mutationFn: opsAuthApi.logout,
    onSettled: () => {
      opsQueryClient.clear();
      window.location.assign("/login");
    },
  });
}
