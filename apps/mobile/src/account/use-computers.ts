import type { AccountEnvironments } from "@sigo/relay/contract";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent } from "react";

import { accountApi, AccountSessionExpired } from "./account-api.ts";

/** 「我的电脑」后台刷新间隔：电脑上线、离线后自动反映到列表和 Inbox。 */
const REFRESH_MS = 10_000;

export type Computer = AccountEnvironments["environments"][number];

/** 账号下的电脑（Spaces 的「我的电脑」与 Inbox 的多电脑订阅共用同一个查询）。 */
export function useComputers(service: URL, onExpired: () => void) {
  const query = useQuery({
    queryKey: ["account-environments", service.origin],
    queryFn: ({ signal }) => accountApi(service).readEnvironments(signal),
    refetchInterval: REFRESH_MS,
    // 后台刷新失败时保留上次的列表，下一轮再试。
    retry: false,
  });
  const expired = query.error instanceof AccountSessionExpired;
  const onSessionExpired = useEffectEvent(onExpired);
  // 会话失效是账号状态的外部变化：通知上层回到登录页。
  useEffect(() => {
    if (expired) onSessionExpired();
  }, [expired]);
  return {
    computers: query.data,
    readAt: query.dataUpdatedAt,
    failed: query.isError && !expired,
    retry: () => void query.refetch(),
  };
}
