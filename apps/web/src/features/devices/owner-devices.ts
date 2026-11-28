import { OWNER_ACCESS_PATHS, ownerDevicesSchema, type AccessPolicy } from "@sigo/access/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { use } from "react";

import { computerClient, type EnvironmentClient } from "../environment/environment-api.ts";
import { WorkbenchContext } from "../workbench/workbench-context.ts";

// 本机主人管理这台电脑的设备（ADR-0014）：桌面窗口与本机浏览器都经 Companion 的 `/api/access/*`，
// 不带设备证明（传输层已认证本机主人）。数据与 `sigo devices` 同一份 Access。

/** 设备列表多久重读一次：在线状态、最近活跃、新设备和批准请求只能轮询得到。 */
const DEVICES_REFRESH_MS = 5_000;
const devicesKey = ["owner-devices"] as const;

/**
 * 本机主人的环境接口：有本机环境连接（桌面、本机浏览器）时是本机 Companion，托管 Web 没有（undefined）。
 * 只能在工作台或设置页里用（电脑取自 WorkbenchContext）。
 */
export function useOwnerClient(): EnvironmentClient | undefined {
  const workbench = use(WorkbenchContext);
  const local = workbench?.localEnvironmentId;
  return workbench && local !== undefined ? computerClient(workbench, local) : undefined;
}

async function readOwnerDevices(client: EnvironmentClient | undefined, signal: AbortSignal) {
  if (!client) throw new Error("No local environment.");
  return ownerDevicesSchema.parse(
    await client.api.post(OWNER_ACCESS_PATHS.devices, { json: {}, signal }).json(),
  );
}

/** 这台电脑的设备、批准请求、撤销过的设备与「新设备需批准」开关；没有本机环境连接时不读。 */
export function useOwnerDevices() {
  const client = useOwnerClient();
  return useQuery({
    queryKey: [...devicesKey, client?.target.environmentId],
    queryFn: ({ signal }) => readOwnerDevices(client, signal),
    enabled: Boolean(client),
    retry: false,
    refetchInterval: DEVICES_REFRESH_MS,
  });
}

/** 本机主人对设备的操作；`policy` 是「新设备需批准」开关。 */
export type OwnerDeviceAction =
  | { action: "confirm" | "revoke" | "restore" | "approve" | "deny"; deviceId: string }
  | { action: "policy"; policy: AccessPolicy };

async function runOwnerAction(client: EnvironmentClient | undefined, request: OwnerDeviceAction) {
  if (!client) throw new Error("No local environment.");
  // 设备或请求已不存在（例如请求刚过期）回 404：ky 抛错，页面提示看过最新列表后再操作。
  if (request.action === "policy")
    await client.api.post(OWNER_ACCESS_PATHS.policy, { json: { policy: request.policy } });
  else
    await client.api.post(OWNER_ACCESS_PATHS[request.action], {
      json: { deviceId: request.deviceId },
    });
}

/** 「是我」、撤销、解除撤销、批准、拒绝与开关：只写环境本地。结果未知时不自动重试。 */
export function useOwnerDeviceAction() {
  const client = useOwnerClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: OwnerDeviceAction) => runOwnerAction(client, request),
    onSettled: () => queryClient.invalidateQueries({ queryKey: devicesKey }),
  });
}

/** 让设备列表立即重读（例如手机刚扫码兑换）。 */
export function useRefreshOwnerDevices(): () => void {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: devicesKey });
}
