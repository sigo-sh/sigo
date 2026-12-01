import { useRouter } from "@tanstack/react-router";

import { useWindowScene, type WindowWorkspaceTarget } from "./window-scene.ts";
import { spaceLink } from "./workbench-links.ts";
import { workspacePosition } from "./workspace-position.ts";

/** 普通 Tab 与 Spaces 点击先准备完整画面，发布后一次写入可返回的窗口历史。 */
export function useOpenWorkspace() {
  const scene = useWindowScene();
  const router = useRouter();
  return (target: WindowWorkspaceTarget) => {
    const current = workspacePosition();
    const link = spaceLink(target.environmentId, target.coreId, target.spaceId);
    if (
      current?.environmentId === target.environmentId &&
      current.coreId === target.coreId &&
      current.spaceId === target.spaceId &&
      (!target.tabId || current.tabId === target.tabId) &&
      (!target.paneId || current.paneId === target.paneId)
    ) {
      if (scene.snapshot().phase === "opening" || scene.snapshot().phase === "failed")
        scene.cancel();
      if (router.history.location.href !== router.buildLocation(link).href)
        void router.navigate(link);
      return;
    }
    void scene.open({
      resolve: () => target,
      navigate: () =>
        router.navigate({ ...link, ...(target.tabId && { state: { tabId: target.tabId } }) }),
    });
  };
}
