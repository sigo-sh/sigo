import {
  COMPANION_STATUS_PATH,
  companionStatusSchema,
  CORE_LOG_PATH,
  CORE_SELECT_PATH,
  CORE_STATE_PATH,
  coreLogEntrySchema,
  coreLogSchema,
  coreSelectReplySchema,
  coreStateSchema,
  ONBOARDING_COMPLETE_PATH,
  ONBOARDING_PATH,
  onboardingStateSchema,
  type CoreLogEntry,
} from "@sigo/environment/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { use } from "react";
import { z } from "zod";

import { reloadPage } from "../account/page-location.ts";
import { useDesktopBridge } from "../desktop/use-desktop-bridge.ts";
import { WorkbenchContext } from "../workbench/workbench-context.ts";
import { computerClient, type EnvironmentClient } from "./environment-api.ts";

// 本机环境的运行状态（SIGO-165，ADR-0014）：core 选择、连接日志、Companion 状态与首次启动引导。
// 都是本机 Companion 的本机主人接口：桌面经协议转发、本机浏览器经同源 `/api`，两边同一份实现。
// 没有本机环境连接（托管 Web）时不可用，查询不发出。

/**
 * 本机 Companion 的本机主人接口：有本机环境连接（桌面、本机浏览器）时是本机 Companion；托管 Web 或不在工作台、
 * 设置页里（电脑取自 WorkbenchContext）时为 undefined。本机运行状态、设备管理与「添加手机」共用。
 */
export function useLocalClient(): EnvironmentClient | undefined {
  const workbench = use(WorkbenchContext);
  const localEnvironmentId = workbench?.localEnvironmentId;
  return workbench && localEnvironmentId !== undefined
    ? computerClient(workbench, localEnvironmentId)
    : undefined;
}

/** 查询与操作里取本机接口：没有本机环境连接时抛错（调用方的查询本应在这种情况下不启用）。 */
export function requireLocalClient(client: EnvironmentClient | undefined): EnvironmentClient {
  if (!client) throw new Error("No local environment connection.");
  return client;
}

async function post(client: EnvironmentClient | undefined, path: string, signal?: AbortSignal) {
  const reply: unknown = await requireLocalClient(client)
    .api.post(path, { json: {}, ...(signal && { signal }) })
    .json();
  return reply;
}

/** 本机运行状态的各个视图（查询键的最后一段）。 */
type LocalView = "core" | "core-log" | "companion" | "onboarding";

function localKey(client: EnvironmentClient | undefined, view: LocalView) {
  return ["local-environment", client?.target.environmentId, view] as const;
}

/** 当前 core 来源与本机候选（「更改」「换一个 socket」用）。 */
export function useLocalCore() {
  const client = useLocalClient();
  return useQuery({
    queryKey: localKey(client, "core"),
    queryFn: async ({ signal }) =>
      coreStateSchema.parse(await post(client, CORE_STATE_PATH, signal)),
    enabled: Boolean(client),
    retry: false,
  });
}

/**
 * 保存 core 选择。选中后 Companion 已切到新 core、结束了连向旧 core 的流：整页重新载入，工作台按新 core 重来。
 * explicit / not_found 时留在对话框里提示，并重读候选。
 */
export function useSelectCore() {
  const client = useLocalClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (socket: string) => {
      const reply = await requireLocalClient(client)
        .api.post(CORE_SELECT_PATH, { json: { socket } })
        .json();
      return coreSelectReplySchema.parse(reply).outcome;
    },
    onSuccess: (outcome) => {
      if (outcome === "selected") reloadPage();
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: localKey(client, "core") }),
  });
}

const processLogSchema = z.array(coreLogEntrySchema);

/** 按时间戳升序合并 Companion `/api/core/log` 与桌面主进程（Companion/TerminalHost）诊断日志。 */
export function mergeDiagnosticLogs(
  companionEntries: readonly CoreLogEntry[],
  processEntries: readonly CoreLogEntry[],
): CoreLogEntry[] {
  if (!processEntries.length) return [...companionEntries];
  if (!companionEntries.length) return [...processEntries];
  return [...companionEntries, ...processEntries].sort((a, b) => a.at - b.at);
}

/** 连接日志：对话框打开时读，开着时每秒重读，跟上自动重连的结果；桌面壳额外合并 Companion/TerminalHost 主进程日志。 */
export function useCoreLog(open: boolean) {
  const client = useLocalClient();
  const bridge = useDesktopBridge();
  const readProcessLog = bridge?.processLog;
  return useQuery({
    queryKey: localKey(client, "core-log"),
    queryFn: async ({ signal }) => {
      const [companionResult, processResult] = await Promise.allSettled([
        client
          ? post(client, CORE_LOG_PATH, signal).then((body) => coreLogSchema.parse(body).entries)
          : Promise.resolve<CoreLogEntry[]>([]),
        readProcessLog
          ? readProcessLog().then((raw) => {
              const parsed = processLogSchema.safeParse(raw);
              return parsed.success ? parsed.data : [];
            })
          : Promise.resolve<CoreLogEntry[]>([]),
      ]);
      const companionEntries = companionResult.status === "fulfilled" ? companionResult.value : [];
      const processEntries = processResult.status === "fulfilled" ? processResult.value : [];
      // Companion 不可达时若桌面主进程已有退出/重启诊断日志仍正常展示；两者都失败才报错。
      if (companionResult.status === "rejected" && processEntries.length === 0) {
        throw companionResult.reason;
      }
      return mergeDiagnosticLogs(companionEntries, processEntries);
    },
    enabled: open && Boolean(client || readProcessLog),
    retry: false,
    gcTime: 0,
    refetchInterval: 1_000,
  });
}

/** 正在服务这台电脑的 Companion 由谁运行；读不到时（重启中、已停止）为错误。 */
export function useCompanionStatus() {
  const client = useLocalClient();
  return useQuery({
    queryKey: localKey(client, "companion"),
    queryFn: async ({ signal }) =>
      companionStatusSchema.parse(await post(client, COMPANION_STATUS_PATH, signal)),
    enabled: Boolean(client),
    retry: false,
  });
}

/** 首次启动引导还要不要显示（完成标记在环境里，桌面与本机浏览器共用）。 */
export function useOnboarding() {
  const client = useLocalClient();
  return useQuery({
    queryKey: localKey(client, "onboarding"),
    queryFn: async ({ signal }) =>
      onboardingStateSchema.parse(await post(client, ONBOARDING_PATH, signal)),
    enabled: Boolean(client),
    retry: false,
    staleTime: Infinity,
  });
}

/** 走完首次启动引导：环境记下后进工作台。 */
export function useCompleteOnboarding() {
  const client = useLocalClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      onboardingStateSchema.parse(await post(client, ONBOARDING_COMPLETE_PATH)),
    onSuccess: (state) => queryClient.setQueryData(localKey(client, "onboarding"), state),
  });
}
