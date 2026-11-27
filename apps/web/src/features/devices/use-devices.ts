import { trustedDevicesSchema, type AccessPolicy } from "@sigo/access/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HTTPError } from "ky";

import { loadDeviceKey } from "../environment/device-key.ts";
import {
  environmentKey,
  proveDevice,
  type EnvironmentClient,
} from "../environment/environment-api.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";

/** 受信设备多久重读一次设备列表，以发现「新设备已连接」和批准请求。 */
const NOTICE_REFRESH_MS = 5_000;

async function readNewDevices(client: EnvironmentClient, signal: AbortSignal) {
  const none = { devices: [], approvals: [] };
  const key = await loadDeviceKey(client.keyScope);
  if (!key) return none;
  try {
    const proof = await proveDevice(client, "devices", key, signal);
    const { currentDeviceId, devices, approvals } = trustedDevicesSchema.parse(
      await client.api.post("/api/devices", { json: proof, signal }).json(),
    );
    return {
      devices: devices.filter(({ id, confirmed }) => !confirmed && id !== currentDeviceId),
      approvals,
    };
  } catch (error) {
    // 访问会话失效时由工作台负责重连或提示，这里只是不再显示提示。
    if (error instanceof HTTPError && error.response.status === 401) return none;
    throw error;
  }
}

/**
 * 经账号自动信任、还没人选「是我」的其他设备，以及等待批准的请求；
 * 本设备已受信（`enabled`）时轮询。
 */
export function useNewDevices(enabled: boolean) {
  const { client } = useWorkbench();
  return useQuery({
    queryKey: ["new-devices", environmentKey(client.target)],
    queryFn: ({ signal }) => readNewDevices(client, signal),
    enabled,
    retry: false,
    refetchInterval: NOTICE_REFRESH_MS,
  });
}

async function act(
  client: EnvironmentClient,
  purpose: "confirm" | "revoke" | "approve" | "deny",
  deviceId: string,
) {
  const key = await loadDeviceKey(client.keyScope);
  if (!key) throw new Error("Missing device key.");
  const path = purpose === "approve" || purpose === "deny" ? "approvals" : "devices";
  await client.api.post(`/api/${path}/${purpose}`, {
    json: { ...(await proveDevice(client, purpose, key)), deviceId },
  });
}

async function changePolicy(client: EnvironmentClient, policy: AccessPolicy) {
  const key = await loadDeviceKey(client.keyScope);
  if (!key) throw new Error("Missing device key.");
  await client.api.post("/api/policy", {
    json: { ...(await proveDevice(client, "policy", key)), policy },
  });
}

/** 设备列表与提示上的「是我」、撤销、批准、拒绝，以及「新设备需批准」开关。 */
export function useDeviceActions() {
  const client = useQueryClient();
  const computer = useWorkbench().client;
  function refresh() {
    return Promise.all([
      client.invalidateQueries({ queryKey: ["environment", "devices"] }),
      client.invalidateQueries({ queryKey: ["new-devices"] }),
    ]);
  }
  const confirm = useMutation({
    mutationFn: (deviceId: string) => act(computer, "confirm", deviceId),
    onSettled: refresh,
  });
  const revoke = useMutation({
    mutationFn: (deviceId: string) => act(computer, "revoke", deviceId),
    onSettled: refresh,
  });
  const approve = useMutation({
    mutationFn: (deviceId: string) => act(computer, "approve", deviceId),
    onSettled: refresh,
  });
  const deny = useMutation({
    mutationFn: (deviceId: string) => act(computer, "deny", deviceId),
    onSettled: refresh,
  });
  const policy = useMutation({
    mutationFn: (policy: AccessPolicy) => changePolicy(computer, policy),
    onSettled: refresh,
  });
  return { confirm, revoke, approve, deny, policy };
}
