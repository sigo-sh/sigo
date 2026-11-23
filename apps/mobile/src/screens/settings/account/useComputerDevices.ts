import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { ComputerDevice, RelayedRemoval, RevocationViewInput } from "@sigla/users";
import { revocationViewOf } from "@sigla/users/shell";

import {
  logOutComputers,
  readAgentRemovals,
  readComputerDevices,
} from "../../../platform/phone-signer/computerLogout";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";

const POLL_MS = 5_000;

/**
 * 设备页的电脑（ADR-0207 §6）：设备会话 × 链上 `extraAgents` 求交（`computerDevicesOf`）。登出 = 签 removal（agent 在链上时，
 * 一次 Face ID）+ 立即结束会话；撤销中继在 server 侧串行跑。
 *
 * `revocations: true`（设备页）时另读中继进度，给出撤销区的读模型（`revocationViewOf`，SIGLA-1710）：有电脑正在撤销时
 * 列表与进度几秒一刷，直到链上确认失效或中继失败；平时不轮询。
 */
export function useComputerDevices(
  metadata: UserSessionMetadata,
  options: { readonly revocations?: boolean } = {},
) {
  const client = useQueryClient();
  const key = ["computer-devices", metadata];
  const removalsKey = ["agent-removals", metadata];
  const logout = useMutation({
    mutationFn: (devices: readonly ComputerDevice[]) => logOutComputers(metadata, devices),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: key }),
        client.invalidateQueries({ queryKey: removalsKey }),
      ]),
  });
  const submitted = logout.isSuccess ? logout.variables : null;
  const revocationInput = (
    devices: readonly ComputerDevice[] | undefined,
    removals: readonly RelayedRemoval[] | undefined,
    removalsFailed: boolean,
  ): RevocationViewInput | null =>
    options.revocations !== true || devices === undefined
      ? null
      : { devices, removals: removalsFailed ? null : (removals ?? []), submitted };
  const polling = () => {
    const input = revocationInput(
      client.getQueryData<ComputerDevice[]>(key),
      client.getQueryData<RelayedRemoval[]>(removalsKey),
      false,
    );
    return (input === null ? 0 : revocationViewOf(input).revoking.length) > 0 ? POLL_MS : false;
  };
  const list = useQuery({
    queryKey: key,
    queryFn: () => readComputerDevices(metadata),
    retry: 1,
    gcTime: 0,
    refetchInterval: polling,
  });
  const removals = useQuery({
    queryKey: removalsKey,
    queryFn: () => readAgentRemovals(metadata),
    enabled: options.revocations === true,
    retry: 1,
    gcTime: 0,
    refetchInterval: polling,
  });
  const current = revocationInput(list.data, removals.data, removals.isError);
  const revocation = current === null ? null : revocationViewOf(current);
  return { list, logout, revocation };
}
