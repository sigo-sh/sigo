import { isRelayId, readRelayOrigin } from "@sigo/relay/contract";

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

// 桌面主区打开账号下另一台电脑（SIGO-112）：`?computer=<环境 id>`。请求经主进程和中继转给那台电脑，
// 设备钥和 AccessSession 都在主进程；不带这个参数时主区是本机。
const computer = desktopWorkbench ? location.searchParams.get("computer") : null;

/** 桌面主区正在显示的另一台电脑；本机（或 Web）时为 undefined。 */
export const desktopComputer: string | undefined = isRelayId(computer) ? computer : undefined;

/** 桌面上另一台电脑里的页面地址；本机的页面不带 `computer`。 */
export function desktopComputerHref(environmentId: string | undefined, path: string) {
  const url = new URL(path, window.location.origin);
  if (environmentId) url.searchParams.set("computer", environmentId);
  return url.pathname + url.search;
}

/** 账号「我的电脑」里打开某个环境的地址。 */
export function remoteEnvironmentHref(service: URL, environmentId: string, path = "/") {
  const url = new URL(path, window.location.origin);
  url.searchParams.set("service", service.origin);
  url.searchParams.set("remote", environmentId);
  return url.pathname + url.search;
}

/** 环境内的链接：远程时保留服务与环境参数，桌面看另一台电脑时保留 `computer`。 */
export function environmentHref(path: string) {
  if (remoteEnvironment)
    return remoteEnvironmentHref(remoteEnvironment.service, remoteEnvironment.environmentId, path);
  return desktopComputer ? desktopComputerHref(desktopComputer, path) : path;
}

/** 设备钥按服务与环境分开存，不同环境看到的是不同的设备公钥。 */
export function deviceKeyScope() {
  return remoteEnvironment
    ? `device:${remoteEnvironment.service.origin}:${remoteEnvironment.environmentId}`
    : "device";
}
