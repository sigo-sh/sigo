import { createContext, use } from "react";

import type { RouterContext } from "../../router.tsx";
import type { DesktopWorkbench } from "../desktop/desktop-workbench.ts";
import { hostRelayAccount, readDesktopService } from "../desktop/host-relay-account.ts";
import {
  computerClient,
  environmentClient,
  type EnvironmentClient,
  type EnvironmentTarget,
} from "../environment/environment-api.ts";
import { browserRelayAccount, type RelayAccount } from "../environment/remote-connection.ts";

// 工作台打开的是哪台电脑：由 `/computers/$environmentId` 的路由参数、router context（本机环境连接与 Host 两个维度）和
// 根路由校验过的 `service` 求出，经 React context 交给工作台里的组件和 hook。不在模块加载时读地址栏。

export interface Workbench {
  /** 有原生壳（Host）：桌面。 */
  readonly host: boolean;
  /** 主区这台电脑。 */
  readonly environmentId: string;
  /** 主区是本机（经本机环境连接直接打开这台电脑的 Companion）；托管 Web 恒为 false。 */
  readonly local: boolean;
  /** 本机环境连接下本机的环境 id；没有本机环境连接（托管 Web）时为 undefined。 */
  readonly localEnvironmentId: string | undefined;
  /** 经中继打开其他电脑的服务：浏览器所选的服务，桌面是所配的账号服务（未配置时 undefined）。 */
  readonly service: URL | undefined;
  /** 经中继打开其他电脑时账号材料从哪来：浏览器直接请求账号服务，桌面经主进程代办（SIGO-167）。 */
  readonly relayAccount: RelayAccount | undefined;
  /** 主区这台电脑的环境接口。 */
  readonly client: EnvironmentClient;
}

/**
 * 按两个维度求出工作台：本机电脑只看本机环境连接，桌面与本机浏览器都走同源 `/api`；其余电脑一律经服务的中继，
 * 用 Web 的中继客户端（桌面与浏览器同一套，ADR-0014）。Host 只决定经中继时的服务与账号材料从哪来。打开别的电脑却没有可用服务时为 undefined（页面提示从服务链接进入）。
 */
export function resolveWorkbench(route: {
  host: DesktopWorkbench | undefined;
  localEnvironmentId: string | undefined;
  service: URL | undefined;
  environmentId: string;
}): Workbench | undefined {
  const { environmentId, host, localEnvironmentId } = route;
  const local = localEnvironmentId !== undefined && environmentId === localEnvironmentId;
  const service = host ? readDesktopService(host) : route.service;
  const relayAccount = !service
    ? undefined
    : host
      ? hostRelayAccount(host)
      : browserRelayAccount(service);
  let target: EnvironmentTarget;
  if (local) target = { via: "local", environmentId };
  else if (service && relayAccount)
    target = { via: "relay", service, environmentId, account: relayAccount };
  else return undefined;
  return {
    host: Boolean(host),
    environmentId,
    local,
    localEnvironmentId,
    service,
    relayAccount,
    client: environmentClient(target),
  };
}

/**
 * 路由里求出某台电脑的工作台。桌面没有本机环境 id（装配错误，守卫已转到错误态）
 * 或打开别的电脑却没有服务时为 undefined。
 */
export function workbenchForRoute(
  context: RouterContext,
  service: URL | undefined,
  environmentId: string,
): Workbench | undefined {
  const localEnvironmentId = context.local?.environmentId;
  if (context.host && !localEnvironmentId) return undefined;
  return resolveWorkbench({ host: context.host, localEnvironmentId, service, environmentId });
}

export const WorkbenchContext = createContext<Workbench | undefined>(undefined);

/** 当前工作台；只能在 `/computers/$environmentId` 页面里用。 */
export function useWorkbench(): Workbench {
  const workbench = use(WorkbenchContext);
  if (!workbench) throw new Error("useWorkbench must be used inside the computer workbench route.");
  return workbench;
}

/** 某台电脑的环境接口（侧栏按电脑汇总、终端所在电脑）。 */
export function useComputerClient(environmentId: string): EnvironmentClient {
  return computerClient(useWorkbench(), environmentId);
}
