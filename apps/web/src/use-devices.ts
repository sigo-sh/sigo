import { trustedDevicesSchema, type AccessPolicy } from "@herdbeat/access/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HTTPError } from "ky";

import { loadDeviceKey } from "./device-key.ts";
import { api, proveDevice } from "./environment-api.ts";
import { remoteEnvironment } from "./relay-route.ts";

/** 受信设备多久重读一次设备列表，以发现「新设备已连接」和批准请求。 */
const NOTICE_REFRESH_MS = 5_000;

async function readNewDevices(signal: AbortSignal) {
  const none = { devices: [], approvals: [] };
  const key = await loadDeviceKey();
  if (!key) return none;
  try {
    const proof = await proveDevice("devices", key, signal);
    const { currentDeviceId, devices, approvals } = trustedDevicesSchema.parse(
      await api.post("/api/devices", { json: proof, signal }).json(),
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
  return useQuery({
    queryKey: ["new-devices", remoteEnvironment?.environmentId ?? "local"],
    queryFn: ({ signal }) => readNewDevices(signal),
    enabled,
    retry: false,
    refetchInterval: NOTICE_REFRESH_MS,
  });
}

async function act(purpose: "confirm" | "revoke" | "approve" | "deny", deviceId: string) {
  const key = await loadDeviceKey();
  if (!key) throw new Error("Missing device key.");
  const path = purpose === "approve" || purpose === "deny" ? "approvals" : "devices";
  await api.post(`/api/${path}/${purpose}`, {
    json: { ...(await proveDevice(purpose, key)), deviceId },
  });
}

async function changePolicy(policy: AccessPolicy) {
  const key = await loadDeviceKey();
  if (!key) throw new Error("Missing device key.");
  await api.post("/api/policy", { json: { ...(await proveDevice("policy", key)), policy } });
}

/** 设备列表与提示上的「是我」、撤销、批准、拒绝，以及「新设备需批准」开关。 */
export function useDeviceActions() {
  const client = useQueryClient();
  function refresh() {
    return Promise.all([
      client.invalidateQueries({ queryKey: ["environment", "devices"] }),
      client.invalidateQueries({ queryKey: ["new-devices"] }),
    ]);
  }
  const confirm = useMutation({
    mutationFn: (deviceId: string) => act("confirm", deviceId),
    onSettled: refresh,
  });
  const revoke = useMutation({
    mutationFn: (deviceId: string) => act("revoke", deviceId),
    onSettled: refresh,
  });
  const approve = useMutation({
    mutationFn: (deviceId: string) => act("approve", deviceId),
    onSettled: refresh,
  });
  const deny = useMutation({
    mutationFn: (deviceId: string) => act("deny", deviceId),
    onSettled: refresh,
  });
  const policy = useMutation({
    mutationFn: changePolicy,
    onSettled: refresh,
  });
  return { confirm, revoke, approve, deny, policy };
}
