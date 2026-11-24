import { trustedDevicesSchema } from "@herdbeat/access/contract";
import { terminalDirectorySchema } from "@herdbeat/terminals/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HTTPError } from "ky";

import { desktopWorkbench } from "./desktop-workbench.ts";
import { getOrCreateDeviceKey, loadDeviceKey } from "./device-key.ts";
import { api, connection, proveDevice } from "./environment-api.ts";
import { remoteEnvironment } from "./relay-route.ts";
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

async function readEnvironment(
  view: "terminals" | "devices",
  key: CryptoKeyPair,
  signal: AbortSignal,
) {
  if (view === "devices") {
    const proof = await proveDevice("devices", key, signal);
    const reply = await api.post("/api/devices", { json: proof, signal }).json();
    return { kind: "devices", devices: trustedDevicesSchema.parse(reply) } as const;
  }
  const proof = await proveDevice("directory", key, signal);
  const reply = await api.post("/api/terminals", { json: proof, signal }).json();
  return { kind: "directory", directory: terminalDirectorySchema.parse(reply) } as const;
}

function isUnauthorized(error: unknown) {
  return error instanceof HTTPError && error.response.status === 401;
}

async function waitingForApproval(waiting: WaitingApproval) {
  if (!connection) throw new Error("Missing remote environment connection.");
  const { name } = await connection.environment();
  return { kind: "approval", waiting, environmentName: name } as const;
}

/**
 * 远程环境：没有 AccessSession 时自动接入（已受信设备直接连接，新设备经代签 grant），
 * 用户点开电脑就看到终端，不输入邀请码。环境要求批准时显示核对码并轮询，
 * 批准后自动打开；过期后重新请求换一个新码；被拒绝后停在「已拒绝」。
 */
async function readRemoteEnvironment(view: "terminals" | "devices", signal: AbortSignal) {
  const remote = remoteEnvironment;
  if (!remote) throw new Error("Missing remote environment.");
  const key = await getOrCreateDeviceKey();
  try {
    return await readEnvironment(view, key, signal);
  } catch (error) {
    if (!isUnauthorized(error)) throw error;
  }
  const waiting = loadWaitingApproval(remote);
  if (waiting) {
    const status = await readApprovalStatus(signal);
    if (status.state === "approved") {
      clearWaitingApproval(remote);
      return readEnvironment(view, key, signal);
    }
    if (status.state === "pending")
      return waitingForApproval({ ...waiting, expiresAt: status.expiresAt });
    if (status.state === "denied") return { kind: "refused", reason: "approval_denied" } as const;
    clearWaitingApproval(remote);
  }
  let joined: WaitingApproval | undefined;
  try {
    joined = await joinRemoteEnvironment(remote, key, signal);
  } catch (error) {
    const reason = remoteRefusal(error);
    if (reason) return { kind: "refused", reason } as const;
    throw error;
  }
  if (joined) return waitingForApproval(joined);
  return readEnvironment(view, key, signal);
}

export function useEnvironment(view: "terminals" | "devices") {
  const client = useQueryClient();
  const queryKey = ["environment", view];
  const environment = useQuery({
    queryKey,
    retry: false,
    // 参数显式标注：否则 data 的类型要从 queryFn 推断，与本回调循环引用。
    refetchInterval: ({ state }: { state: { data?: { kind: string } | undefined } }) =>
      state.data?.kind === "approval" ? APPROVAL_POLL_MS : false,
    queryFn: async ({ signal }) => {
      if (desktopWorkbench)
        return {
          kind: "directory",
          directory: terminalDirectorySchema.parse(await desktopWorkbench.discover()),
        } as const;
      if (remoteEnvironment) return readRemoteEnvironment(view, signal);
      const key = await loadDeviceKey();
      if (!key) return { kind: "unpaired" } as const;
      try {
        return await readEnvironment(view, key, signal);
      } catch (error) {
        if (isUnauthorized(error)) return { kind: "disconnected" } as const;
        throw error;
      }
    },
  });
  const authorize = useMutation({
    mutationFn: async (invitation: string | undefined) => {
      const key = await getOrCreateDeviceKey();
      if (remoteEnvironment) {
        await joinRemoteEnvironment(remoteEnvironment, key);
      } else if (invitation === undefined) {
        await api.post("/api/connect", {
          json: await proveDevice("connect", key),
        });
      } else {
        const proof = await proveDevice("pair", key);
        await api.post("/api/pair", { json: { ...proof, invitation } });
      }
    },
    onSuccess: () => client.invalidateQueries({ queryKey }),
  });
  const logout = useMutation({
    mutationFn: async () => {
      // 等待批准时「取消」也走这里：环境撤回请求。
      await api.post("/api/logout");
      if (remoteEnvironment) clearWaitingApproval(remoteEnvironment);
    },
    onSuccess: async () => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, { kind: "disconnected" });
      authorize.reset();
    },
  });
  return { environment, authorize, logout };
}
