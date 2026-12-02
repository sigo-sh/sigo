import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import type { MouseEvent } from "react";

import { computerClient } from "../environment/environment-api.ts";
import { retryScreenPort } from "../environment/screen-channel.ts";
import { environmentQuery } from "../environment/use-environment.ts";
import {
  sameTarget,
  sceneLink,
  sceneLocation,
  useWindowScene,
  type WindowSceneHandoff,
  type WindowSceneIntent,
  type WindowSceneTarget,
} from "./window-scene.ts";
import { useWorkbench } from "./workbench-context.ts";
import { workspacePosition } from "./workspace-position.ts";

/** 带修饰键及中键的链接由浏览器处理，保留复制和新窗口的语义。 */
export function opensHere(event: MouseEvent) {
  return !(
    event.defaultPrevented ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    event.button !== 0
  );
}

/** 所有入口在完整画面发布后才写地址。同一个 Space 的 Tab 只进 history.state，分享链接仍指向 Space。 */
export function useSceneNavigation() {
  const router = useRouter();
  return async (target: WindowSceneTarget) => {
    const location = router.history.location;
    const link = sceneLink(target);
    const tabId = target.kind === "workspace" ? target.tabId : undefined;
    if (
      router.buildLocation(link).href !== location.href ||
      (tabId && tabId !== location.state.tabId)
    )
      await router.navigate(link);
  };
}

/** 重选前台目标时沿用实时画面；若另一次切换正在准备，取消它。 */
export function keepDisplayedScene(scene: WindowSceneHandoff, target: WindowSceneTarget) {
  const { displayed, phase, request } = scene.snapshot();
  const current = workspacePosition();
  const alreadyShown =
    target.kind === "workspace"
      ? current?.environmentId === target.environmentId &&
        current.coreId === target.coreId &&
        current.spaceId === target.spaceId &&
        (!target.tabId || current.tabId === target.tabId) &&
        (!target.paneId || (!current.expanded && current.paneId === target.paneId))
      : !!displayed && sameTarget(displayed, target);
  if (alreadyShown && (phase === "opening" || phase === "failed")) {
    scene.cancel();
    request?.intent.restoreAddress?.();
  }
  return alreadyShown;
}

export function useOpenScene() {
  const scene = useWindowScene();
  const navigate = useSceneNavigation();
  const workbench = useWorkbench();
  const cache = useQueryClient();
  return (target: WindowSceneTarget, onOpen?: () => void, focus?: WindowSceneIntent["focus"]) => {
    if (keepDisplayedScene(scene, target)) {
      onOpen?.();
      return;
    }
    void scene.open({
      ...(focus && { focus }),
      choice: target,
      resolve(_signal, retry) {
        if (!retry) return target;
        const client = computerClient(workbench, sceneLocation(target).environmentId);
        return retryScreenPort(client)
          .then(() => cache.fetchQuery(environmentQuery(client, workbench.host, "terminals")))
          .then(() => target);
      },
      async navigate(target) {
        await navigate(target);
        onOpen?.();
      },
    });
  };
}
