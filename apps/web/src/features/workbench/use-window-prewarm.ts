import { hashKey, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";

import { computerClient } from "../environment/environment-api.ts";
import { locateTerminal } from "../inbox/use-inbox-navigation.ts";
import { layoutQuery } from "./layout-api.ts";
import { SceneHints } from "./scene-hints.ts";
import { fitsSceneAllocation } from "./scene-resources.ts";
import { paneTerminals } from "./tab-status.ts";
import { sceneLocation, type WindowWorkspaceTarget } from "./window-scene.ts";
import { useWorkbench } from "./workbench-context.ts";
import { workspacePosition } from "./workspace-position.ts";

/** 只从已经同步的布局选择预热目标，借用空着的候选槽。授权仍由该槽的正常环境查询裁决。 */
export function useWindowPrewarm(activeCore: string | undefined) {
  const [enabled] = useState(() => {
    try {
      return localStorage.getItem("sigo:debug:tab-retention") !== "recent";
    } catch {
      return true;
    }
  });
  const [hints] = useState(() => new SceneHints());
  const entries = useSyncExternalStore(hints.subscribe, hints.snapshot);
  const cache = useQueryClient();
  const workbench = useWorkbench();
  const [quiet, setQuiet] = useState(() => !document.hidden);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const quietAfterInput = () => {
      clearTimeout(timer);
      setQuiet(false);
      if (!document.hidden) timer = setTimeout(() => setQuiet(true), 300);
    };
    const input = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".terminal-viewport"))
        quietAfterInput();
    };
    document.addEventListener("keydown", input, true);
    document.addEventListener("compositionstart", input, true);
    document.addEventListener("visibilitychange", quietAfterInput);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", input, true);
      document.removeEventListener("compositionstart", input, true);
      document.removeEventListener("visibilitychange", quietAfterInput);
    };
  }, []);
  const [candidate, setCandidate] = useState<{
    target: WindowWorkspaceTarget;
    explicit: boolean;
  }>();
  useEffect(() => {
    // 掠过一串标签只准备最后一个。实际点击直接进入交接，不等这个定时器。
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout>;
    const keys = new Set(
      entries.map((entry) => {
        const { environmentId, coreId } = sceneLocation(entry);
        return hashKey(layoutQuery(computerClient(workbench, environmentId), coreId).queryKey);
      }),
    );
    function pick() {
      let selected: typeof candidate;
      const position = workspacePosition();
      for (const entry of entries) {
        if (entry.kind === "empty") continue;
        const { environmentId, coreId } = sceneLocation(entry);
        const client = computerClient(workbench, environmentId);
        const query = layoutQuery(client, coreId);
        const layout = cache.getQueryData(query.queryKey)?.value;
        if (!layout || cache.getQueryState(query.queryKey)?.status !== "success") continue;
        const current =
          position?.environmentId === environmentId && position.coreId === coreId
            ? position
            : undefined;
        const pane =
          entry.kind === "workspace"
            ? entry
            : locateTerminal(layout, entry.reference.address, current);
        if (
          !pane ||
          (current?.spaceId === pane.spaceId && (!pane.tabId || pane.tabId === current.tabId))
        )
          continue;
        const space = layout.spaces.find((item) => item.id === pane.spaceId);
        const tab = pane.tabId
          ? space?.tabs.find((item) => item.id === pane.tabId)
          : space?.tabs[0];
        if (!tab) continue;
        if (workbench.environmentId !== environmentId || activeCore !== coreId) {
          const shell = document.querySelector(".workbench-shell");
          const pixels =
            Math.round(innerWidth * devicePixelRatio) * Math.round(innerHeight * devicePixelRatio);
          const panes = paneTerminals(tab.root).length;
          // 空闲槽最多占一个小分屏，其余目标交给请求时的正常预算。
          if (!shell || panes > 4 || !fitsSceneAllocation(shell, pixels, panes)) continue;
        }
        selected = {
          explicit: hints.isExplicit(entry),
          target: {
            kind: "workspace",
            environmentId,
            coreId,
            spaceId: pane.spaceId,
            ...(pane.tabId && { tabId: pane.tabId }),
            ...(pane.paneId && { paneId: pane.paneId }),
          },
        };
        break;
      }
      setCandidate((current) =>
        JSON.stringify(current) === JSON.stringify(selected) ? current : selected,
      );
    }
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(pick, 90);
    };
    schedule();
    const stop = cache.getQueryCache().subscribe(({ type, query }) => {
      if ((type === "updated" || type === "removed") && keys.has(query.queryHash)) schedule();
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [activeCore, enabled, entries, cache, workbench, hints]);
  return { hints, candidate: candidate?.target, explicit: candidate?.explicit, quiet, enabled };
}
