import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { terminalDirectorySchema } from "@herdbeat/terminals/contract";
import { HTTPError } from "ky";
import { getOrCreateDeviceKey, loadDeviceKey } from "./device-key.js";
import { api, proveDevice } from "./environment-api.js";

const directoryKey = ["directory"];
export function useEnvironment() {
  const client = useQueryClient();
  const directory = useQuery({
    queryKey: directoryKey,
    retry: false,
    queryFn: async () => {
      const key = await loadDeviceKey();
      if (!key) return { kind: "unpaired" } as const;
      try {
        const proof = await proveDevice("directory", key);
        const reply = await api.post("/api/terminals", { json: proof }).json();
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
    onSuccess: () => client.invalidateQueries({ queryKey: directoryKey }),
  });
  const logout = useMutation({
    mutationFn: async () => {
      await api.post("/api/logout");
    },
    onSuccess: async () => {
      await client.cancelQueries({ queryKey: directoryKey });
      client.setQueryData(directoryKey, { kind: "disconnected" });
      authorize.reset();
    },
  });
  return { directory, authorize, logout };
}
