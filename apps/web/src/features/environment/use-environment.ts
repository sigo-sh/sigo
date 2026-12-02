import { trustedDevicesSchema } from "@sigo/access/contract";
import type { ClientTransportScope } from "@sigo/environment/contract";
import { terminalDirectorySchema } from "@sigo/terminals/contract";
import {
  queryOptions,
  useIsFetching,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { HTTPError } from "ky";

import { useWorkbench } from "../workbench/workbench-context.ts";
import { getOrCreateDeviceKey } from "./device-key.ts";
import { environmentKey, proveDevice, type EnvironmentClient } from "./environment-api.ts";
import {
  clearEnvironmentSignedOut,
  getCachedEnvironmentProjection,
  isEnvironmentSignedOut,
  markEnvironmentSignedOut,
  probeEnvironmentProjection,
  reconnectEnvironmentProjection,
  useAnyEnvironmentRenewing,
  useEnvironmentProjection,
} from "./environment-projection.ts";
import {
  clearWaitingApproval,
  joinRemoteEnvironment,
  loadWaitingApproval,
  readApprovalStatus,
  remoteRefusal,
  type WaitingApproval,
} from "./remote-access.ts";

/** 等待批准时多久查一次状态（用于 `devices` 视图单次读取或历史导航兜底）。 */
const APPROVAL_POLL_MS = 2_000;

async function readEnvironment(
  client: EnvironmentClient,
  view: "terminals" | "devices",
  key: CryptoKeyPair,
  signal: AbortSignal,
) {
  if (view === "devices") {
    const proof = await proveDevice(client, "devices", key, signal);
    const reply = await client.api.post("/api/devices", { json: proof, signal }).json();
    return { kind: "devices", devices: trustedDevicesSchema.parse(reply) } as const;
  }
  const proof = await proveDevice(client, "directory", key, signal);
  const reply = await client.api.post("/api/terminals", { json: proof, signal }).json();
  return { kind: "directory", directory: terminalDirectorySchema.parse(reply) } as const;
}

function isUnauthorized(error: unknown) {
  return error instanceof HTTPError && error.response.status === 401;
}

async function waitingForApproval(client: EnvironmentClient, waiting: WaitingApproval) {
  if (!client.connection) throw new Error("Missing remote environment connection.");
  const { name } = await client.connection.environment();
  return { kind: "approval", waiting, environmentName: name } as const;
}

/**
 * 远程环境按需单次读取（用于设置页 `/api/devices` 与路由/场景一次性兜底）：
 * 目录实时同步统一由 `/api/environment/stream` 驱动，不再周期轮询 `/api/terminals`。
 */
export async function readRemoteEnvironment(
  client: EnvironmentClient,
  view: "terminals" | "devices",
  signal: AbortSignal,
) {
  const remote = client.target;
  if (remote.via !== "relay") throw new Error("Missing remote environment.");
  const key = await getOrCreateDeviceKey(client.keyScope);
  try {
    return await readEnvironment(client, view, key, signal);
  } catch (error) {
    const reason = remoteRefusal(error);
    if (reason) return { kind: "refused", reason } as const;
    if (!isUnauthorized(error)) throw error;
  }
  const waiting = loadWaitingApproval(remote);
  if (waiting) {
    const status = await readApprovalStatus(client, signal);
    if (status.state === "approved") {
      clearWaitingApproval(remote);
      return readEnvironment(client, view, key, signal);
    }
    if (status.state === "pending")
      return waitingForApproval(client, { ...waiting, expiresAt: status.expiresAt });
    if (status.state === "denied") return { kind: "refused", reason: "approval_denied" } as const;
    clearWaitingApproval(remote);
  }
  let joined: WaitingApproval | undefined;
  try {
    joined = await joinRemoteEnvironment(client, key, signal);
  } catch (error) {
    const reason = remoteRefusal(error);
    if (reason) return { kind: "refused", reason } as const;
    throw error;
  }
  if (joined) return waitingForApproval(client, joined);
  return readEnvironment(client, view, key, signal);
}

/**
 * 环境正在重读或经中继换取新 AccessSession：终端重连按钮等它完成后再连，
 * 避免带着旧会话触发一次必然失败的 401（SIGO-97 B12）。
 */
export function useEnvironmentRenewing(): boolean {
  const fetching = useIsFetching({ queryKey: ["environment"] }) > 0;
  const streamRenewing = useAnyEnvironmentRenewing();
  return fetching || streamRenewing;
}

async function readLocalEnvironment(client: EnvironmentClient, signal: AbortSignal) {
  try {
    const reply = await client.api.post("/api/terminals", { json: {}, signal }).json();
    return { kind: "directory", directory: terminalDirectorySchema.parse(reply) } as const;
  } catch (error) {
    if (error instanceof HTTPError && error.response.status === 403)
      return { kind: "local_unauthorized" } as const;
    throw error;
  }
}

/** 工作台读到的环境状态；「已退出」只由退出操作写入。 */
type EnvironmentState =
  | Awaited<ReturnType<typeof readRemoteEnvironment>>
  | Awaited<ReturnType<typeof readLocalEnvironment>>
  | { readonly kind: "disconnected" };

function useEnvironmentKey(view: "terminals" | "devices") {
  const { client: computer } = useWorkbench();
  return ["environment", view, environmentKey(computer.target)];
}

/**
 * 读这台电脑的环境状态（目录、等待批准、被拒或已退出）。
 * 终端目录视图（桌面、本机浏览器、经中继 Web）全量订阅 Companion 的 `/api/environment/stream`，
 * 去掉旧的周期性 `/api/terminals` 轮询，并同时暴露传输范围与退避进度。
 */
export function useEnvironmentQuery(view: "terminals" | "devices") {
  const { client: computer, host } = useWorkbench();
  const useStream = view === "terminals";
  const stream = useEnvironmentProjection(computer, host, useStream);
  const query = useQuery({
    ...environmentQuery(computer, host, view),
    enabled: !useStream,
  });

  if (!useStream) {
    const transportScope: ClientTransportScope = query.isError
      ? computer.target.via === "local"
        ? "companion_unavailable"
        : "relay_disconnected"
      : "connected";
    return {
      ...query,
      transportScope,
      coreUnavailable: false,
      streamDisconnected: query.isError,
      disconnectedAt: query.errorUpdatedAt,
      retryAttempt: 0,
      nextRetryAt: null as number | null,
      streamRecoveries: 0,
      probe: () => void query.refetch(),
    };
  }

  let data: EnvironmentState | undefined;
  if (stream.status === "local_unauthorized") {
    data = { kind: "local_unauthorized" };
  } else if (stream.status === "disconnected") {
    data = { kind: "disconnected" };
  } else if (stream.status === "refused" && stream.refusal) {
    data = { kind: "refused", reason: stream.refusal };
  } else if (stream.status === "approval" && stream.approval) {
    data = {
      kind: "approval",
      waiting: stream.approval.waiting,
      environmentName: stream.approval.environmentName,
    };
  } else if (stream.projection) {
    data = { kind: "directory", directory: stream.projection.directory };
  } else if (query.data && query.data.kind !== "disconnected") {
    data = query.data;
  }

  const isError =
    stream.status === "error" ||
    stream.coreUnavailable ||
    (stream.streamDisconnected &&
      stream.status !== "local_unauthorized" &&
      stream.status !== "refused" &&
      stream.status !== "approval" &&
      stream.status !== "disconnected");
  const isPending = !data && !isError;
  const isSuccess = Boolean(data) && !isError;
  const isFetching = (stream.status === "connecting" && !data) || stream.renewing;

  return {
    ...query,
    data,
    error: isError ? stream.error : null,
    isError,
    isPending,
    isSuccess,
    isFetching,
    dataUpdatedAt: stream.updatedAt,
    errorUpdatedAt: stream.errorUpdatedAt,
    transportScope: stream.transportScope,
    coreUnavailable: stream.coreUnavailable,
    streamDisconnected: stream.streamDisconnected,
    disconnectedAt: stream.disconnectedAt,
    retryAttempt: stream.retryAttempt,
    nextRetryAt: stream.nextRetryAt,
    streamRecoveries: stream.recoveries,
    refetch: () => reconnectEnvironmentProjection(computer, { force: true }),
    probe: () => probeEnvironmentProjection(computer),
  };
}

export function environmentQuery(
  computer: EnvironmentClient,
  _host: boolean,
  view: "terminals" | "devices",
) {
  const identity = environmentKey(computer.target);
  const local = computer.target.via === "local";
  return queryOptions({
    queryKey: ["environment", view, identity],
    retry: false,
    refetchInterval: ({ state }: { state: { data?: { kind: string } | undefined } }) => {
      if (view === "devices" && state.data?.kind === "approval") return APPROVAL_POLL_MS;
      return false;
    },
    queryFn: async ({ signal }): Promise<EnvironmentState> => {
      if (view === "terminals") {
        const cached = getCachedEnvironmentProjection(computer);
        if (cached) return { kind: "directory", directory: cached.directory } as const;
      }
      if (local) return readLocalEnvironment(computer, signal);
      if (isEnvironmentSignedOut(computer)) return { kind: "disconnected" } as const;
      return readRemoteEnvironment(computer, view, signal);
    },
  });
}

/** 「重新连接」与「退出这台电脑」：操作状态属于发起它的页面，换电脑时随页面一起重置。 */
export function useEnvironmentActions(view: "terminals" | "devices") {
  const client = useQueryClient();
  const { client: computer } = useWorkbench();
  const identity = environmentKey(computer.target);
  const queryKey = useEnvironmentKey(view);
  const authorize = useMutation({
    mutationFn: async () => {
      await joinRemoteEnvironment(computer, await getOrCreateDeviceKey(computer.keyScope));
    },
    onSuccess: async () => {
      clearEnvironmentSignedOut(computer);
      client.removeQueries({ queryKey: ["environment", "terminals", identity] });
      await reconnectEnvironmentProjection(computer, { force: true });
      await client.invalidateQueries({ queryKey });
    },
  });
  const logout = useMutation({
    mutationFn: async () => {
      markEnvironmentSignedOut(computer);
      await computer.api.post("/api/logout");
      if (computer.target.via === "relay") clearWaitingApproval(computer.target);
    },
    onSuccess: async () => {
      const keys = (["terminals", "devices"] as const).map((each) => [
        "environment",
        each,
        identity,
      ]);
      await Promise.all(keys.map((key) => client.cancelQueries({ queryKey: key })));
      for (const key of keys) client.setQueryData(key, { kind: "disconnected" });
      authorize.reset();
    },
  });
  return { authorize, logout };
}

export function useEnvironment(view: "terminals" | "devices") {
  return { environment: useEnvironmentQuery(view), ...useEnvironmentActions(view) };
}
