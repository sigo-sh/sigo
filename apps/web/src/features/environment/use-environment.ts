import { trustedDevicesSchema } from "@sigo/access/contract";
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
  getCachedEnvironmentProjection,
  reconnectEnvironmentProjection,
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

/** 等待批准时多久查一次状态：批准后新设备要「自动打开」。 */
const APPROVAL_POLL_MS = 2_000;
/** 多久读一次本机 core 目录：没开窗格时也要及时发现 core 断开。断开后的重读由退避重连负责。 */
const LOCAL_DIRECTORY_POLL_MS = 5_000;
/** 桌面看另一台电脑时多久重读一次它的目录：经中继，失联后也照常重试（窗格保留最后一帧，DeskStatePanes）。 */
const REMOTE_DIRECTORY_POLL_MS = 10_000;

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
 * 远程环境：没有 AccessSession 时自动接入（已受信设备直接连接，新设备经代签 grant），
 * 用户点开电脑就看到终端。环境要求批准时显示核对码并轮询，
 * 批准后自动打开；过期后重新请求换一个新码；被拒绝后停在「已拒绝」。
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
    // 账号里没有这台电脑（格式合法但不属于这个账号、已解除）：不是连不上，按被拒说明原因，不重试接入。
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
 * 环境正在重读（含会话失效后经中继重新接入、换新会话）。终端流断开会触发重读；这期间点「重新连接终端」
 * 发出的请求还带着旧会话，会被拒（401）。重连按钮等它读完再连。
 */
export function useEnvironmentRenewing(): boolean {
  return useIsFetching({ queryKey: ["environment"] }) > 0;
}

/**
 * 经同源 `/api` 读本机目录（桌面窗口与本机浏览器）。本机浏览器的本机主人 cookie 无效（过期、Companion 重启过、没经 token 打开）时
 * 本机监听回 403，按 `local_unauthorized` 提示用 `sigo open` 重新打开；其余失败照常抛出（core 断开等）。
 */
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

/**
 * 本页用户点了退出的电脑（按环境身份）：在点「重新连接」之前不自动接入。否则退出时断开的终端流会触发重新读取，
 * 悄悄再连一次，并和「重新连接」的那次互相顶掉会话。
 */
const signedOut = new Set<string>();

function useEnvironmentKey(view: "terminals" | "devices") {
  const { client: computer } = useWorkbench();
  return ["environment", view, environmentKey(computer.target)];
}

/**
 * 读这台电脑的环境状态（目录、等待批准、被拒或已退出）。只读查询按环境身份缓存，换电脑不必重新挂载；
 * 桌面本机工作台默认消费 `/api/environment/stream` 事件推送（不再做周期性 `/api/terminals` 轮询）。
 */
export function useEnvironmentQuery(view: "terminals" | "devices") {
  const { client: computer, host } = useWorkbench();
  const streamLocal = host && computer.target.via === "local" && view === "terminals";
  const stream = useEnvironmentProjection(computer, host, streamLocal);
  const query = useQuery({
    ...environmentQuery(computer, host, view),
    enabled: !streamLocal,
  });

  if (!streamLocal) return query;

  const data: EnvironmentState | undefined =
    stream.status === "local_unauthorized"
      ? { kind: "local_unauthorized" }
      : stream.projection
        ? { kind: "directory", directory: stream.projection.directory }
        : undefined;
  const isError = stream.status === "error" || (stream.streamDisconnected && !stream.projection);
  const isPending = !data && !isError;
  const isSuccess = Boolean(data) && !isError;
  const isFetching = stream.status === "connecting" && !data;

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
    refetch: () => reconnectEnvironmentProjection(computer),
  };
}

export function environmentQuery(
  computer: EnvironmentClient,
  host: boolean,
  view: "terminals" | "devices",
) {
  const identity = environmentKey(computer.target);
  // 本机（桌面窗口与本机浏览器同一种）走同源 `/api`；其他电脑走 Web 的中继客户端（SIGO-167）。
  const local = computer.target.via === "local";
  const streamLocal = host && local && view === "terminals";
  return queryOptions({
    queryKey: ["environment", view, identity],
    retry: false,
    // 参数显式标注：否则 data 的类型要从 queryFn 推断，与本回调循环引用。
    refetchInterval: ({
      state,
    }: {
      state: { data?: { kind: string } | undefined; status: string };
    }) => {
      if (streamLocal) return false;
      if (local) {
        if (state.data?.kind === "local_unauthorized") return false;
        return state.status === "error" ? false : LOCAL_DIRECTORY_POLL_MS;
      }
      if (state.data?.kind === "approval") return APPROVAL_POLL_MS;
      // 桌面主区看另一台电脑：持续重读，失联时窗格保留最后一帧；被拒或已退出时停下。
      if (host && state.data?.kind !== "refused" && state.data?.kind !== "disconnected")
        return REMOTE_DIRECTORY_POLL_MS;
      return false;
    },
    queryFn: async ({ signal }): Promise<EnvironmentState> => {
      if (streamLocal) {
        const cached = getCachedEnvironmentProjection(computer);
        if (cached) return { kind: "directory", directory: cached.directory } as const;
      }
      if (local) return readLocalEnvironment(computer, signal);
      if (signedOut.has(identity)) return { kind: "disconnected" } as const;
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
      signedOut.delete(identity);
      await joinRemoteEnvironment(computer, await getOrCreateDeviceKey(computer.keyScope));
    },
    onSuccess: () => client.invalidateQueries({ queryKey }),
  });
  const logout = useMutation({
    mutationFn: async () => {
      // 等待批准时「取消」也走这里：环境撤回请求。
      signedOut.add(identity);
      await computer.api.post("/api/logout");
      if (computer.target.via === "relay") clearWaitingApproval(computer.target);
    },
    // 退出的是整台电脑：两个视图（工作台目录、设置里的设备）都置为已退出。设置弹窗叠在工作台上，
    // 关掉后工作台要直接显示「已退出这台电脑」，不能留着退出前的目录。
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
