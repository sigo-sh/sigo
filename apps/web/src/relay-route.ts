import { isRelayId, readRelayOrigin } from "@herdbeat/relay/contract";

import { desktopWorkbench } from "./desktop-workbench.ts";

// 经中继打开账号里的环境：`?service=<服务 origin>&remote=<环境 id>`（`environment` 留给终端链接）。
// 服务（账号 + 中继同一个 Worker）给出环境公钥与账号 JWT；终端请求走端到端加密隧道。

const location = new URL(window.location.href);
const service = desktopWorkbench
  ? undefined
  : readRelayOrigin(location.searchParams.get("service"));
const id = location.searchParams.get("remote");

export interface RemoteEnvironment {
  service: URL;
  environmentId: string;
}

export const remoteEnvironment: RemoteEnvironment | undefined =
  service && isRelayId(id) ? { service, environmentId: id } : undefined;

/** 账号「我的电脑」里打开某个环境的地址。 */
export function remoteEnvironmentHref(service: URL, environmentId: string, path = "/") {
  const url = new URL(path, window.location.origin);
  url.searchParams.set("service", service.origin);
  url.searchParams.set("remote", environmentId);
  return url.pathname + url.search;
}

/** 环境内的链接：远程时保留服务与环境参数。 */
export function environmentHref(path: string) {
  return remoteEnvironment
    ? remoteEnvironmentHref(remoteEnvironment.service, remoteEnvironment.environmentId, path)
    : path;
}

/** 设备钥按服务与环境分开存，不同环境看到的是不同的设备公钥。 */
export function deviceKeyScope() {
  return remoteEnvironment
    ? `device:${remoteEnvironment.service.origin}:${remoteEnvironment.environmentId}`
    : "device";
}
