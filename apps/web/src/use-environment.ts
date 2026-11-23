import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { trustedDevicesSchema } from "@herdbeat/access/contract";
import { terminalDirectorySchema } from "@herdbeat/terminals/contract";
import { HTTPError } from "ky";
import { getOrCreateDeviceKey, loadDeviceKey } from "./device-key.js";
import { desktopWorkbench } from "./desktop-workbench.js";
import { api, proveDevice } from "./environment-api.js";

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
          directory: terminalDirectorySchema.parse(
            await desktopWorkbench.discover(),
          ),
        } as const;
      const key = await loadDeviceKey();
      if (!key) return { kind: "unpaired" } as const;
      try {
        if (view === "devices") {
          const proof = await proveDevice("devices", key, signal);
          const reply = await api
            .post("/api/devices", { json: proof, signal })
            .json();
          return {
            kind: "devices",
            devices: trustedDevicesSchema.parse(reply),
          } as const;
        }
        const proof = await proveDevice("directory", key, signal);
        const reply = await api
          .post("/api/terminals", { json: proof, signal })
          .json();
        return {
          kind: "directory",
          directory: terminalDirectorySchema.parse(reply),
        } as const;
      } catch (error) {
        if (error instanceof HTTPError && error.response.status === 401) {
          return { kind: "disconnected" } as const;
        }
        throw error;
      }
    },
  });
  const authorize = useMutation({
    mutationFn: async (invitation: string | undefined) => {
      const key = await getOrCreateDeviceKey();
      if (invitation === undefined) {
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
