import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import {
  desktopAccountSchema,
  desktopEnvironmentsSchema,
  type DesktopAccountState,
  type DesktopWorkbench,
} from "./desktop-workbench.ts";
import { useDesktopBridge } from "./use-desktop-bridge.ts";

// 桌面主进程经 IPC 提供的账号与「我的电脑」。凭据留在主进程；本机设备经 Companion API 管理（devices/owner-devices.ts）。

const accountKey = ["desktop-account"] as const;
const environmentsKey = ["desktop-environments"] as const;
/** 「我的电脑」的在线状态来自中继，Companion 心跳 10 秒一次。 */
const ENVIRONMENTS_REFRESH_MS = 10_000;

async function readAccount(desktop: DesktopWorkbench | undefined): Promise<DesktopAccountState> {
  if (!desktop) return { kind: "unavailable" };
  const state = desktopAccountSchema.safeParse(await desktop.account());
  if (!state.success) throw new Error("Invalid desktop account state.");
  return state.data;
}

/** 桌面账号状态；主进程通知变化时重读。 */
export function useDesktopAccount() {
  const desktop = useDesktopBridge();
  const queryClient = useQueryClient();
  useEffect(
    () =>
      desktop?.onAccountChange(() => {
        void queryClient.invalidateQueries({ queryKey: accountKey });
        void queryClient.invalidateQueries({ queryKey: environmentsKey });
      }),
    [desktop, queryClient],
  );
  return useQuery({ queryKey: accountKey, queryFn: () => readAccount(desktop) });
}

export function useDesktopSignOut() {
  const desktop = useDesktopBridge();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await desktop?.signOut();
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: accountKey }),
  });
}

async function readEnvironments(desktop: DesktopWorkbench | undefined) {
  const environments = desktopEnvironmentsSchema.safeParse(await desktop?.environments());
  if (!environments.success) throw new Error("Invalid desktop environments.");
  return environments.data ?? null;
}

/** 「我的电脑」：已登录时轮询；会话失效时主进程回到未登录并通知账号变化。 */
export function useDesktopEnvironments(enabled: boolean) {
  const desktop = useDesktopBridge();
  return useQuery({
    queryKey: environmentsKey,
    queryFn: () => readEnvironments(desktop),
    enabled: enabled && Boolean(desktop),
    retry: false,
    refetchInterval: ENVIRONMENTS_REFRESH_MS,
  });
}
