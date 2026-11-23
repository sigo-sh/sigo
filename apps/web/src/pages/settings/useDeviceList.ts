import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { ComputerDevice } from "@sigla/users";

import {
  logOutOtherComputers,
  readDeviceList,
} from "@/platform/auth/paired-phone/pairedPhoneRuntime";

/**
 * 设备页的数据（ADR-0207 §6）：设备会话 × 链上 `extraAgents`。登出别的电脑 = 送手机一条撤销待签请求，
 * 等手机签完（「在手机上确认」弹窗由 `PhoneApprovalDialogHost` 统一出）；撤销中继在 server 串行跑，
 * 有待撤销时列表几秒一刷，直到链上确认。
 */
export function useDeviceList(sessionId: string) {
  const client = useQueryClient();
  const key = ["paired-devices", sessionId];
  const logout = useMutation({
    mutationFn: (devices: readonly ComputerDevice[]) => logOutOtherComputers(devices),
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  const list = useQuery({
    queryKey: key,
    queryFn: readDeviceList,
    // 刚在手机上确认过撤销：中继要几秒到一分钟才确认 missing，期间轮询；平时不轮询（待撤销可能一直挂着等手机）。
    refetchInterval: (query) =>
      logout.isSuccess &&
      query.state.data?.computers.some((device) => device.state === "revokePending")
        ? 5_000
        : false,
  });
  return { list, logout };
}
