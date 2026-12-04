import type { LayoutDocument, LayoutNode } from "@sigo/layout/contract";
import type { TerminalReference } from "@sigo/terminals/contract";
import { hashKey, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { MouseEvent } from "react";

import { computerClient } from "../environment/environment-api.ts";
import { environmentQuery } from "../environment/use-environment.ts";
import { layoutQuery } from "../workbench/layout-api.ts";
import { findPane } from "../workbench/layout-tree.tsx";
import { keepDisplayedScene, opensHere, useSceneNavigation } from "../workbench/use-open-scene.ts";
import { focusScene } from "../workbench/window-scene.ts";
import { useWindowScene, type WindowSceneTarget } from "../workbench/window-scene.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";
import { workspacePosition, type PanePosition } from "../workbench/workspace-position.ts";

function matchesTerminal(node: LayoutNode | undefined, address: string) {
  return node?.type === "block" && node.content?.terminal === address;
}

function firstTerminalPane(node: LayoutNode, address: string): string | undefined {
  if (matchesTerminal(node, address)) return node.id;
  if (node.type === "row" || node.type === "column") {
    for (const child of node.children ?? []) {
      const found = firstTerminalPane(child, address);
      if (found) return found;
    }
  }
  return undefined;
}

export function locateTerminal(
  document: LayoutDocument | null,
  address: string,
  current: ReturnType<typeof workspacePosition>,
) {
  let firstMatch: PanePosition | undefined;
  let spaceMatch: typeof firstMatch;
  for (const space of document?.spaces ?? []) {
    for (const tab of space.tabs) {
      const inCurrentSpace = current?.spaceId === space.id;
      const inCurrentTab = inCurrentSpace && current?.tabId === tab.id;
      const focused = inCurrentTab && current?.paneId;
      const paneId =
        focused && matchesTerminal(findPane(tab.root, focused), address)
          ? focused
          : firstTerminalPane(tab.root, address);
      if (!paneId) continue;
      const match = { spaceId: space.id, tabId: tab.id, paneId };
      if (inCurrentTab) return match;
      if (inCurrentSpace) spaceMatch ??= match;
      firstMatch ??= match;
    }
  }
  return spaceMatch ?? firstMatch;
}

/** 还没有快照时，请求与推送谁先给出布局就用谁；此意图取消不影响其他布局订阅。 */
function firstLayout(
  cache: QueryClient,
  query: ReturnType<typeof layoutQuery>,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const key = hashKey(query.queryKey);
  return new Promise<void>((resolve, reject) => {
    const stop = () => fail(signal.reason);
    const unsubscribe = cache.getQueryCache().subscribe(({ query: updated }) => {
      if (updated.queryHash === key && cache.getQueryData(query.queryKey)) ready();
    });
    function cleanup() {
      unsubscribe();
      signal.removeEventListener("abort", stop);
    }
    function ready() {
      cleanup();
      resolve();
    }
    function fail(reason: unknown) {
      cleanup();
      reject(reason);
    }
    signal.addEventListener("abort", stop, { once: true });
    void cache.fetchQuery(query).then(ready, fail);
  });
}

/** 普通点击由窗口交接到目标场景；修饰键继续使用终端的独立链接。 */
export function useInboxNavigation(destination: "layout" | "terminal" = "layout") {
  const open = useTerminalNavigation(destination);
  return (event: MouseEvent, reference: TerminalReference, onOpen?: () => void) => {
    if (!opensHere(event)) return false;
    event.preventDefault();
    return open(reference, onOpen);
  };
}

/**
 * 打开一个终端：布局里有它时切到它所在的 Space / 标签 / 窗格（本机常挂时就地呈现），没有时进单终端页。
 * Inbox 行与命令面板共用（SIGO-298）。
 */
export function useTerminalNavigation(destination: "layout" | "terminal" = "layout") {
  const navigate = useSceneNavigation();
  const workbench = useWorkbench();
  const cache = useQueryClient();
  const scene = useWindowScene();

  return (reference: TerminalReference, onOpen?: () => void): Promise<boolean> => {
    const { environmentId, coreId, address } = reference;
    const visible = workspacePosition();
    const current =
      visible?.environmentId === environmentId && visible.coreId === coreId ? visible : undefined;
    const client = computerClient(workbench, environmentId);
    const query = layoutQuery(client, coreId);
    let previous: { document: LayoutDocument | null; target: WindowSceneTarget } | undefined;
    function latestTarget(): WindowSceneTarget {
      const snapshot = cache.getQueryData(query.queryKey);
      if (!snapshot) throw new Error("Could not read the Space for this terminal.");
      // 投影未变时复用上次定位，准备期间不在每一帧遍历所有 Space。
      if (previous?.document === snapshot.value) return previous.target;
      const pane = locateTerminal(snapshot.value, address, current);
      const target: WindowSceneTarget = pane
        ? { kind: "workspace", environmentId, coreId, ...pane }
        : { kind: "terminal", reference };
      previous = { document: snapshot.value, target };
      return target;
    }
    function cachedTarget(): WindowSceneTarget | undefined {
      if (destination === "terminal") return { kind: "terminal", reference } as const;
      if (cache.getQueryData(query.queryKey)) return latestTarget();
    }
    const resolveTarget = (signal: AbortSignal) => {
      return (
        cachedTarget() ??
        firstLayout(cache, query, signal).then(() => {
          signal.throwIfAborted();
          return latestTarget();
        })
      );
    };
    async function retryTarget(signal: AbortSignal) {
      const access = await cache.fetchQuery(environmentQuery(client, workbench.host, "terminals"));
      signal.throwIfAborted();
      if (access.kind !== "directory") throw new Error("Target computer is unreachable.");
      return resolveTarget(signal);
    }
    const target = cachedTarget();
    if (target && keepDisplayedScene(scene, target)) {
      const shown = document.querySelector(".window-scene-slot:not([inert])");
      if (shown) focusScene(shown);
      onOpen?.();
      return Promise.resolve(true);
    }
    return scene.open({
      choice: { kind: "terminal", reference },
      resolve: (signal, retry) => (retry ? retryTarget(signal) : resolveTarget(signal)),
      ...(destination === "layout" && { revalidate: latestTarget }),
      async navigate(target) {
        await navigate(target);
        onOpen?.();
      },
    });
  };
}
