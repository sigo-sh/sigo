import { createContext, use } from "react";

import type { RouterContext } from "../../router.tsx";
import {
  computerClient,
  environmentClient,
  type EnvironmentClient,
  type EnvironmentTarget,
} from "../environment/environment-api.ts";

// 工作台打开的是哪台电脑：由 `/computers/$environmentId` 的路由参数、router context（壳与桌面 bridge）和
// 根路由校验过的 `service` 求出，经 React context 交给工作台里的组件和 hook。不在模块加载时读地址栏。

export interface Workbench {
  readonly shell: "desktop" | "browser";
  /** 主区这台电脑。 */
  readonly environmentId: string;
  /** 桌面上主区是本机（直连本机 core）；浏览器恒为 false。 */
  readonly local: boolean;
  /** 桌面本机的环境 id（preload 给出）；浏览器为 undefined。 */
  readonly localEnvironmentId: string | undefined;
  /** 浏览器所选的 Sigo 服务；桌面为 undefined。 */
  readonly service: URL | undefined;
  /** 主区这台电脑的环境接口。 */
  readonly client: EnvironmentClient;
}

/** 按壳求出工作台；浏览器没有可用服务时为 undefined（页面提示从服务链接进入）。 */
export function resolveWorkbench(
  route:
    | { shell: "desktop"; localEnvironmentId: string; environmentId: string }
    | { shell: "browser"; service: URL | undefined; environmentId: string },
): Workbench | undefined {
  const { environmentId } = route;
  let target: EnvironmentTarget;
  if (route.shell === "desktop") target = { shell: "desktop", environmentId };
  else if (route.service) target = { shell: "browser", service: route.service, environmentId };
  else return undefined;
  return {
    shell: route.shell,
    environmentId,
    local: route.shell === "desktop" && environmentId === route.localEnvironmentId,
    localEnvironmentId: route.shell === "desktop" ? route.localEnvironmentId : undefined,
    service: route.shell === "browser" ? route.service : undefined,
    client: environmentClient(target),
  };
}

/**
 * 路由里求出某台电脑的工作台：桌面按 router context 里的本机环境 id，浏览器按所选服务。
 * 桌面没有本机环境 id（装配错误，守卫已转到错误态）或浏览器没有服务时为 undefined。
 */
export function workbenchForRoute(
  context: RouterContext,
  service: URL | undefined,
  environmentId: string,
): Workbench | undefined {
  if (context.shell === "desktop")
    return context.localEnvironmentId
      ? resolveWorkbench({
          shell: "desktop",
          localEnvironmentId: context.localEnvironmentId,
          environmentId,
        })
      : undefined;
  return resolveWorkbench({ shell: "browser", service, environmentId });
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
  return computerClient(useWorkbench().client, environmentId);
}
