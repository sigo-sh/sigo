import { trustedDevicesSchema } from "@herdbeat/access/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HTTPError } from "ky";

import { loadDeviceKey } from "./device-key.ts";
import { api, proveDevice } from "./environment-api.ts";
import { remoteEnvironment } from "./relay-route.ts";

/** 受信设备多久重读一次设备列表，以发现「新设备已连接」。 */
const NOTICE_REFRESH_MS = 5_000;

async function readNewDevices(signal: AbortSignal) {
  const key = await loadDeviceKey();
  if (!key) return [];
  try {
    const proof = await proveDevice("devices", key, signal);
    const { currentDeviceId, devices } = trustedDevicesSchema.parse(
      await api.post("/api/devices", { json: proof, signal }).json(),
    );
    return devices.filter(({ id, confirmed }) => !confirmed && id !== currentDeviceId);
  } catch (error) {
    // 访问会话失效时由工作台负责重连或提示，这里只是不再显示提示。
    if (error instanceof HTTPError && error.response.status === 401) return [];
    throw error;
  }
}

/** 经账号自动信任、还没人选「是我」的其他设备；本设备已受信（`enabled`）时轮询。 */
export function useNewDevices(enabled: boolean) {
  return useQuery({
    queryKey: ["new-devices", remoteEnvironment?.environmentId ?? "local"],
    queryFn: ({ signal }) => readNewDevices(signal),
    enabled,
    retry: false,
    refetchInterval: NOTICE_REFRESH_MS,
  });
}

async function act(purpose: "confirm" | "revoke", deviceId: string) {
  const key = await loadDeviceKey();
  if (!key) throw new Error("Missing device key.");
  await api.post(`/api/devices/${purpose}`, {
    json: { ...(await proveDevice(purpose, key)), deviceId },
  });
}

/** 设备列表与「新设备已连接」上的「是我」与撤销。 */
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
  return { confirm, revoke };
}
