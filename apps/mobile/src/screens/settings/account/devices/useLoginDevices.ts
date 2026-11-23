import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { LoginDevice, LoginDevicePage } from "@sigla/users";

import { ensureLoginDevice } from "../../../../platform/users/loginInstallation";
import { withUserData } from "../../../../platform/users/userDataAccess";
import type { UserSessionMetadata } from "../../../../platform/users/userSessionAccess";

export function useLoginDevices(metadata: UserSessionMetadata) {
  const client = useQueryClient();
  const key = ["user-login-devices", metadata];
  const list = useInfiniteQuery({
    queryKey: key,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      await ensureLoginDevice(metadata);
      return withUserData(metadata, (api, token) => api.listDevices(token, pageParam));
    },
    getNextPageParam: (page: LoginDevicePage) => page.nextCursor,
    retry: 1,
    gcTime: 0,
  });
  const revoke = useMutation({
    mutationFn: (device: LoginDevice) =>
      withUserData(metadata, (api, token) =>
        api.revokeDevice(token, device.deviceId, device.generation),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
    onError: () => client.invalidateQueries({ queryKey: key }),
  });
  const target = revoke.variables;
  const completion = useQuery({
    queryKey: ["user-login-devices", metadata, "revocation", target],
    queryFn: () => {
      if (!target) throw new Error("Device required");
      return withUserData(metadata, (api, token) =>
        api.deviceRevocation(token, target.deviceId, target.generation),
      );
    },
    enabled: revoke.isSuccess && revoke.data === "revoking" && target !== undefined,
    refetchInterval: (query) => (query.state.data === "revoked" ? false : 2_000),
    retry: false,
    gcTime: 0,
  });
  return { list, revoke, completion, status: completion.data ?? revoke.data };
}
