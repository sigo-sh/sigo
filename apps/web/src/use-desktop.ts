import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import {
  addPhoneCodeSchema,
  addPhoneStatusSchema,
  coreLogSchema,
  coreSelectOutcomeSchema,
  desktopAccountSchema,
  desktopCoreSchema,
  desktopEnvironmentsSchema,
  desktopOnboardingSchema,
  deviceActionResultSchema,
  localDevicesSchema,
  type DesktopAccountState,
  type DesktopDeviceAction,
  type DesktopWorkbench,
} from "./desktop-workbench.ts";
import { useDesktopBridge } from "./use-desktop-bridge.ts";

// 桌面主进程经 IPC 提供的账号、「我的电脑」与本机设备。凭据留在主进程；设备操作由主进程交给本机 Companion。

const accountKey = ["desktop-account"] as const;
const environmentsKey = ["desktop-environments"] as const;
const devicesKey = ["desktop-devices"] as const;

/** 设备列表多久重读一次：在线状态与最近活跃只能轮询得到。 */
const DEVICES_REFRESH_MS = 5_000;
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

async function readDevices(desktop: DesktopWorkbench | undefined) {
  const devices = localDevicesSchema.safeParse(await desktop?.devices({ action: "list" }));
  if (!devices.success) throw new Error("Invalid local devices.");
  return devices.data;
}

/** 环境本机的设备、批准请求与开关；Companion 报告新设备或新请求时立即重读。 */
export function useLocalDevices() {
  const desktop = useDesktopBridge();
  const queryClient = useQueryClient();
  useEffect(
    () =>
      desktop?.onDevicesChange(() => {
        void queryClient.invalidateQueries({ queryKey: devicesKey });
      }),
    [desktop, queryClient],
  );
  return useQuery({
    queryKey: devicesKey,
    queryFn: () => readDevices(desktop),
    enabled: Boolean(desktop),
    retry: false,
    refetchInterval: DEVICES_REFRESH_MS,
  });
}

async function runDeviceAction(
  desktop: DesktopWorkbench | undefined,
  request: DesktopDeviceAction,
) {
  const result = deviceActionResultSchema.safeParse(await desktop?.devices(request));
  // 设备或请求已不存在（例如请求刚过期）：按失败提示，由用户看过最新列表后再操作。
  if (!result.success || !result.data.done) throw new Error("Device action not applied.");
}

/** 「是我」、撤销、批准、拒绝与开关：只写环境本地。结果未知时不自动重试。 */
export function useLocalDeviceAction() {
  const desktop = useDesktopBridge();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: DesktopDeviceAction) => runDeviceAction(desktop, request),
    onSettled: () => queryClient.invalidateQueries({ queryKey: devicesKey }),
  });
}

const addPhoneKey = ["desktop-add-phone"] as const;
/** 等待扫码时多久查一次这张码有没有被兑换（Companion 也会推送设备变化）。 */
const ADD_PHONE_STATUS_MS = 2_000;

async function startAddPhone(desktop: DesktopWorkbench | undefined) {
  const code = addPhoneCodeSchema.safeParse(await desktop?.addPhone.start());
  if (!code.success) throw new Error("Invalid add-phone code.");
  return code.data;
}

async function readAddPhoneStatus(desktop: DesktopWorkbench | undefined) {
  const status = addPhoneStatusSchema.safeParse(await desktop?.addPhone.status());
  if (!status.success) throw new Error("Invalid add-phone status.");
  return status.data ?? null;
}

/**
 * 「添加手机」对话框打开期间的二维码：打开时签一张码，`attempt` 变化（过期刷新、再添加一台）时换新码，
 * 关掉时由调用方 stop。码本身不缓存、不重试：每张都是一次性的。
 */
export function useAddPhoneCode(attempt: number) {
  const desktop = useDesktopBridge();
  return useQuery({
    queryKey: [...addPhoneKey, "code", attempt],
    queryFn: () => startAddPhone(desktop),
    enabled: Boolean(desktop),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

/** 当前二维码的状态：等待中轮询，兑换后（「已连接」）或过期后停止。 */
export function useAddPhoneStatus(attempt: number, enabled: boolean) {
  const desktop = useDesktopBridge();
  const queryClient = useQueryClient();
  useEffect(
    () =>
      desktop?.onDevicesChange(() => {
        void queryClient.invalidateQueries({ queryKey: [...addPhoneKey, "status"] });
      }),
    [desktop, queryClient],
  );
  return useQuery({
    queryKey: [...addPhoneKey, "status", attempt],
    queryFn: () => readAddPhoneStatus(desktop),
    enabled: enabled && Boolean(desktop),
    retry: false,
    gcTime: 0,
    refetchInterval: (query) =>
      query.state.data?.state === "waiting" || query.state.data === undefined
        ? ADD_PHONE_STATUS_MS
        : false,
  });
}

/** 关掉对话框：作废还没被兑换的码。 */
export function useStopAddPhone(): () => void {
  const desktop = useDesktopBridge();
  return () => {
    void desktop?.addPhone.stop();
  };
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
