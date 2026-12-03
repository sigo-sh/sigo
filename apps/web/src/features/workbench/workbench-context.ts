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
 * 求出的工作台按输入缓存（SIGO-296）：它是整棵工作台的 context 值，每次换地址（新的 search、新的 URL 实例）都
 * 给一个新对象，会让所有读它的窗格、侧栏行在点击后整棵重渲染。同一个 Host、同一组本机环境、服务、电脑给同一个对象。
 */
const NO_HOST = {};
const resolved = new WeakMap<object, Map<string, Workbench | undefined>>();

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
  const service = host ? readDesktopService(host) : route.service;
  let byHost = resolved.get(host ?? NO_HOST);
  if (!byHost) {
    byHost = new Map();
    resolved.set(host ?? NO_HOST, byHost);
  }
  const key = JSON.stringify([localEnvironmentId, service?.href, environmentId]);
  if (byHost.has(key)) return byHost.get(key);
  const workbench = buildWorkbench(host, localEnvironmentId, service, environmentId);
  byHost.set(key, workbench);
  return workbench;
}

function buildWorkbench(
  host: DesktopWorkbench | undefined,
  localEnvironmentId: string | undefined,
  service: URL | undefined,
  environmentId: string,
): Workbench | undefined {
  const local = localEnvironmentId !== undefined && environmentId === localEnvironmentId;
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

const perComputer = new WeakMap<Workbench, Map<string, Workbench>>();

/**
 * 主区常挂的某台电脑那一层的工作台（同一身份、换成那台电脑的接口）。按 (工作台, 电脑) 缓存（SIGO-296）：
 * 每层的 context 值在列表里逐个求出，Compiler 不记忆循环里的对象；每次重渲染给新对象会让那层所有窗格跟着重渲染。
 */
export function computerWorkbench(workbench: Workbench, environmentId: string): Workbench {
  let byId = perComputer.get(workbench);
  if (!byId) {
    byId = new Map();
    perComputer.set(workbench, byId);
  }
  let layer = byId.get(environmentId);
  if (!layer) {
    const client = computerClient(workbench, environmentId);
    layer = { ...workbench, environmentId, local: client.target.via === "local", client };
    byId.set(environmentId, layer);
  }
  return layer;
}

/** 某台电脑的环境接口（侧栏按电脑汇总、终端所在电脑）。 */
export function useComputerClient(environmentId: string): EnvironmentClient {
  return computerClient(useWorkbench(), environmentId);
}
