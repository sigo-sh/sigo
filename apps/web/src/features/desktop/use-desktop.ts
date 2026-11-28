import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import {
  coreLogSchema,
  coreSelectOutcomeSchema,
  desktopAccountSchema,
  desktopCoreSchema,
  desktopEnvironmentsSchema,
  desktopOnboardingSchema,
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

const coreKey = ["desktop-core"] as const;

async function readCore(desktop: DesktopWorkbench | undefined) {
  const core = desktopCoreSchema.safeParse(await desktop?.core.state());
  if (!core.success) throw new Error("Invalid desktop core state.");
  return core.data;
}

/** 当前 core 来源与本机候选（「更改」「换一个 socket」用）。 */
export function useDesktopCore() {
  const desktop = useDesktopBridge();
  return useQuery({
    queryKey: coreKey,
    queryFn: () => readCore(desktop),
    enabled: Boolean(desktop),
    retry: false,
  });
}

async function selectCore(desktop: DesktopWorkbench | undefined, socket: string) {
  const outcome = coreSelectOutcomeSchema.safeParse(await desktop?.core.select(socket));
  if (!outcome.success) throw new Error("Invalid core selection reply.");
  return outcome.data;
}

/** 保存 core 选择；成功后主进程重新载入工作台，失败或被拒时重读候选。 */
export function useSelectCore() {
  const desktop = useDesktopBridge();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (socket: string) => selectCore(desktop, socket),
    onSettled: () => queryClient.invalidateQueries({ queryKey: coreKey }),
  });
}

async function readCoreLog(desktop: DesktopWorkbench | undefined) {
  const log = coreLogSchema.safeParse(await desktop?.core.log());
  if (!log.success) throw new Error("Invalid core log.");
  return log.data;
}

/** 连接日志：对话框打开时读，开着时每秒重读，跟上自动重连的结果。 */
export function useCoreLog(open: boolean) {
  const desktop = useDesktopBridge();
  return useQuery({
    queryKey: [...coreKey, "log"],
    queryFn: () => readCoreLog(desktop),
    enabled: open && Boolean(desktop),
    retry: false,
    gcTime: 0,
    refetchInterval: 1_000,
  });
}

const onboardingKey = ["desktop-onboarding"] as const;

async function readOnboarding(desktop: DesktopWorkbench | undefined) {
  const state = desktopOnboardingSchema.safeParse(await desktop?.onboarding.state());
  if (!state.success) throw new Error("Invalid onboarding state.");
  return state.data;
}

/** 首次启动引导还要不要显示。 */
export function useOnboarding() {
  const desktop = useDesktopBridge();
  return useQuery({
    queryKey: onboardingKey,
    queryFn: () => readOnboarding(desktop),
    enabled: Boolean(desktop),
    retry: false,
    staleTime: Infinity,
  });
}

/** 走完首次启动引导：主进程记下后进工作台。 */
export function useCompleteOnboarding() {
  const desktop = useDesktopBridge();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const state = desktopOnboardingSchema.safeParse(await desktop?.onboarding.complete());
      if (!state.success) throw new Error("Invalid onboarding state.");
      return state.data;
    },
    onSuccess: (state) => queryClient.setQueryData(onboardingKey, state),
  });
}
