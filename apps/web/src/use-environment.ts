import { trustedDevicesSchema } from "@herdbeat/access/contract";
import { terminalDirectorySchema } from "@herdbeat/terminals/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HTTPError } from "ky";

import { desktopWorkbench } from "./desktop-workbench.ts";
import { getOrCreateDeviceKey, loadDeviceKey } from "./device-key.ts";
import { api, proveDevice } from "./environment-api.ts";
import { remoteEnvironment } from "./relay-route.ts";
import { joinRemoteEnvironment, remoteRefusal } from "./remote-access.ts";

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

/**
 * 远程环境：没有 AccessSession 时自动接入（已受信设备直接连接，新设备经代签 grant），
 * 用户点开电脑就看到终端，不输入邀请码。
 */
async function readRemoteEnvironment(view: "terminals" | "devices", signal: AbortSignal) {
  if (!remoteEnvironment) throw new Error("Missing remote environment.");
  const key = await getOrCreateDeviceKey();
  try {
    return await readEnvironment(view, key, signal);
  } catch (error) {
    if (!isUnauthorized(error)) throw error;
  }
  try {
    await joinRemoteEnvironment(remoteEnvironment, key, signal);
  } catch (error) {
    const reason = remoteRefusal(error);
    if (reason) return { kind: "refused", reason } as const;
    throw error;
  }
  return readEnvironment(view, key, signal);
}

export function useEnvironment(view: "terminals" | "devices") {
  const client = useQueryClient();
  const queryKey = ["environment", view];
  const environment = useQuery({
    queryKey,
    retry: false,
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
      await api.post("/api/logout");
    },
    onSuccess: async () => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, { kind: "disconnected" });
      authorize.reset();
    },
  });
  const revoke = useMutation({
    mutationFn: async (deviceId: string) => {
      const key = await loadDeviceKey();
      if (!key) throw new Error("Missing device key.");
      await api.post("/api/devices/revoke", {
        json: { ...(await proveDevice("revoke", key)), deviceId },
      });
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
  return { environment, authorize, logout, revoke };
}
