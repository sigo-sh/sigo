import { isRelayId } from "@sigo/relay/contract";
import { useRouter, type RouterHistory } from "@tanstack/react-router";
import { useLayoutEffect, useState } from "react";

import type { RouterContext, createAppRouter } from "../../router.tsx";
import { selectedService } from "../account/service-choice.ts";
import { retryScreenPort } from "../environment/screen-channel.ts";
import { environmentQuery } from "../environment/use-environment.ts";
import { TERMINAL_ROUTE, terminalFromParams } from "../terminals/terminal-links.ts";
import { computerSpaces } from "./computer-spaces.ts";
import { layoutQuery } from "./layout-api.ts";
import { defaultSpaceSelection } from "./space-selection.ts";
import {
  sameTarget,
  sceneLink,
  type WindowSceneHandoff,
  type WindowSceneTarget,
} from "./window-scene.ts";
import { workbenchForRoute } from "./workbench-context.ts";
import { searchId, workbenchSearchSchema } from "./workbench-links.ts";
import { subscribeWorkspacePosition, workspacePosition } from "./workspace-position.ts";

type Location = RouterHistory["location"];

function readAddress(router: ReturnType<typeof createAppRouter>, location: Location) {
  const parsed = router.parseLocation(location);
  const [, params, leaf] = router.getMatchedRoutes(parsed.pathname);
  const { environmentId } = params;
  if (!environmentId || !isRelayId(environmentId)) return;
  let target: WindowSceneTarget | undefined;
  const tabId = searchId.parse(location.state.tabId);
  if (leaf?.id === TERMINAL_ROUTE) {
    const reference = terminalFromParams(params);
    if (!reference) return;
    target = { kind: "terminal", reference };
  } else if (leaf?.id === "/computers/$environmentId") {
    const { core, space } = workbenchSearchSchema.parse(parsed.search);
    if (space && core)
      target = {
        kind: "workspace",
        environmentId,
        coreId: core,
        spaceId: space,
        ...(tabId && { tabId }),
      };
  } else return;
  const service = selectedService(parsed.search);
  return { environmentId, service, target, tabId, settings: parsed.search.settings };
}

/** 空间链接可能只指明电脑。按侧栏相同的投影顺序定位默认 Space。 */
async function resolveAddress(
  context: RouterContext,
  address: NonNullable<ReturnType<typeof readAddress>>,
  signal: AbortSignal,
  retry: boolean,
) {
  const { environmentId, service, target } = address;
  const workbench = workbenchForRoute(context, service, environmentId);
  if (!workbench) throw new Error("找不到目标电脑。");
  const cache = context.queryClient;
  const query = environmentQuery(workbench.client, workbench.host, "terminals");
  if (retry) {
    await retryScreenPort(workbench.client);
    await cache.fetchQuery(query);
  }
  signal.throwIfAborted();
  if (target) return target;
  const environment = await cache.ensureQueryData(query);
  if (environment.kind !== "directory") throw new Error("无法访问目标电脑。");
  const core = environment.directory.cores[0];
  if (!core) throw new Error("目标电脑还没有 core。");
  const layout = await cache.ensureQueryData(layoutQuery(workbench.client, core.coreId));
  signal.throwIfAborted();
  const space = defaultSpaceSelection(computerSpaces([core], [layout]), core.coreId);
  // 没有 Space 的工作台也要能从终端页返回：交接空目标，由外壳渲染空状态。
  if (!space) return { kind: "empty", environmentId, coreId: core.coreId } as const;
  return {
    kind: "workspace",
    environmentId,
    ...space,
    ...(address.tabId && { tabId: address.tabId }),
  } as const;
}

function sameAddress(left: Location, right: Location) {
  return left.href === right.href && left.state.tabId === right.state.tabId;
}

/** history 先于路由组件收到浏览器事件；在这一调用栈冻结旧场景，后一次 POP 可以立即取消前一次。 */
export function useWindowHistory(scene: WindowSceneHandoff) {
  const router = useRouter();
  const [initial] = useState(() => readAddress(router, router.history.location)?.target);
  useLayoutEffect(() => {
    let committed = router.history.location;
    let restoring = false;
    const stop = router.history.subscribe(({ location, action }) => {
      const previous = readAddress(router, committed);
      const next = readAddress(router, location);
      if (!previous || !next || previous.service?.origin !== next.service?.origin) {
        scene.reset();
        committed = location;
        return;
      }
      if (restoring) return;
      const { displayed, phase } = scene.snapshot();
      const target = next.target;
      // 自己发布（完整交接）或就地呈现（SIGO-290）后写的地址：画面已经是它，不再按地址打开一次。
      if (
        (phase === "published" || phase === "idle") &&
        displayed &&
        action.type === "PUSH" &&
        router.buildLocation(sceneLink(displayed)).href === location.href
      ) {
        committed = location;
        return;
      }
      // 打开或关闭设置只叠加浮层；返回一个尚在准备时离开的源地址也不需要重新取样。
      const samePlace =
        previous.environmentId === next.environmentId &&
        (previous.target && target
          ? sameTarget(previous.target, target)
          : previous.target === target);
      if (
        samePlace &&
        (phase !== "published" ||
          previous.settings !== next.settings ||
          (displayed && target && sameTarget(displayed, target)))
      ) {
        if (previous.settings === next.settings && (phase === "opening" || phase === "failed"))
          scene.cancel();
        committed = location;
        return;
      }
      const position = workspacePosition();
      if (
        action.type === "REPLACE" &&
        committed.href === location.href &&
        !committed.state.tabId &&
        location.state.tabId === position?.tabId
      ) {
        committed = location;
        return;
      }
      const source =
        displayed ??
        (position
          ? {
              kind: "workspace" as const,
              environmentId: position.environmentId,
              coreId: position.coreId,
              spaceId: position.spaceId,
              tabId: position.tabId,
            }
          : undefined);
      // 初次授权、无 Space 和失效链接没有已发布场景。失效地址不能充当需要保留的来源。
      if (!source) {
        scene.reset();
        committed = location;
        return;
      }
      scene.remember(source);
      const restore = (address: Location) => {
        if (sameAddress(router.history.location, address)) return;
        restoring = true;
        try {
          router.history.replace(address.href, address.state);
        } finally {
          restoring = false;
        }
      };
      const sourceAddress = committed;
      void scene.open({
        resolve: (signal, retry) =>
          retry || !target ? resolveAddress(router.options.context, next, signal, retry) : target,
        async navigate(published) {
          restore(
            published.kind === "workspace" && published.tabId
              ? { ...location, state: { ...location.state, tabId: published.tabId } }
              : location,
          );
          committed = router.history.location;
        },
        restoreAddress() {
          restore(sourceAddress);
          committed = router.history.location;
        },
      });
    });
    return () => {
      stop();
      scene.reset();
    };
  }, [router, scene]);
  useLayoutEffect(() => {
    function rememberTab() {
      const position = workspacePosition();
      if (!position || scene.snapshot().phase !== "idle") return;
      const location = router.history.location;
      const address = readAddress(router, location);
      if (
        location.state.tabId ||
        address?.environmentId !== position.environmentId ||
        (address.target &&
          (address.target.kind !== "workspace" ||
            address.target.spaceId !== position.spaceId ||
            address.target.coreId !== position.coreId))
      )
        return;
      // 首次打开共享链接时记住实际展示的标签，之后返回这条记录仍能恢复同一个标签。
      router.history.replace(location.href, { ...location.state, tabId: position.tabId });
    }
    rememberTab();
    return subscribeWorkspacePosition(rememberTab);
  }, [router, scene]);
  return initial;
}
