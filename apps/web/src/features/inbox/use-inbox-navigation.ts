import type { LayoutDocument, LayoutNode } from "@sigo/layout/contract";
import type { TerminalReference } from "@sigo/terminals/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, type MouseEvent } from "react";

import { toast } from "../../ui/index.ts";
import { computerClient } from "../environment/environment-api.ts";
import { retryScreenPort } from "../environment/screen-channel.ts";
import { environmentQuery } from "../environment/use-environment.ts";
import { terminalLink } from "../terminals/terminal-links.ts";
import { layoutQuery } from "../workbench/layout-api.ts";
import { findPane } from "../workbench/layout-tree.tsx";
import { requestPaneFocus, requestTerminalFocus } from "../workbench/pane-requests.ts";
import { useWindowScene } from "../workbench/window-scene.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";
import { spaceLink, workbenchSearchSchema } from "../workbench/workbench-links.ts";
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

function locateTerminal(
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

/** 修饰键和中键保留链接的浏览器行为。 */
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

/** 普通点击沿共享布局打开；链接仍可用浏览器的新标签页或复制地址操作。 */
export function useInboxNavigation() {
  const router = useRouter();
  const workbench = useWorkbench();
  const cache = useQueryClient();
  const scene = useWindowScene();
  const latest = useRef(0);
  const paneFocus = useRef<
    { pathname: string; coreId: string; spaceId: string; cancel: () => void } | undefined
  >(undefined);
  useEffect(() => {
    const unsubscribe = router.history.subscribe(({ location }) => {
      const focus = paneFocus.current;
      if (!focus) return;
      const search = workbenchSearchSchema.parse(router.parseLocation(location).search);
      if (
        location.pathname !== focus.pathname ||
        search.core !== focus.coreId ||
        search.space !== focus.spaceId
      ) {
        focus.cancel();
        paneFocus.current = undefined;
      }
    });
    return () => {
      unsubscribe();
      paneFocus.current?.cancel();
      paneFocus.current = undefined;
      latest.current += 1;
    };
  }, [router]);

  return async (event: MouseEvent, reference: TerminalReference, onOpen: () => void) => {
    if (!opensHere(event)) return false;
    event.preventDefault();
    paneFocus.current?.cancel();
    paneFocus.current = undefined;
    const sequence = ++latest.current;
    const origin = router.history.location;
    const { environmentId, coreId, address } = reference;
    const visible = workspacePosition();
    const current =
      visible?.environmentId === environmentId && visible.coreId === coreId ? visible : undefined;
    const client = computerClient(workbench, environmentId);
    const query = layoutQuery(client, coreId);
    const resolve = async (signal?: AbortSignal, retry = false) => {
      if (retry) {
        retryScreenPort(client);
        const access = await cache.fetchQuery(
          environmentQuery(client, workbench.host, "terminals"),
        );
        signal?.throwIfAborted();
        if (access.kind !== "directory") throw new Error("目标电脑无法访问。");
      }
      if (!cache.getQueryData(query.queryKey)) await cache.fetchQuery(query);
      signal?.throwIfAborted();
      const layout = cache.getQueryData(query.queryKey);
      if (!layout) throw new Error("没能读取终端所在的 Space。");
      const pane = locateTerminal(layout.value, address, current);
      return { reference, ...(pane && { pane }) };
    };
    const navigate = async ({ pane }: { pane?: PanePosition }) => {
      if (pane) {
        const link = spaceLink(environmentId, coreId, pane.spaceId);
        const cancel = requestPaneFocus(pane.paneId, { environmentId, coreId, ...pane });
        paneFocus.current = {
          pathname: router.buildLocation(link).pathname,
          coreId,
          spaceId: pane.spaceId,
          cancel,
        };
        await router.navigate(link);
      } else {
        requestTerminalFocus(reference);
        await router.navigate(terminalLink(reference));
      }
      onOpen();
    };
    if (environmentId !== workbench.environmentId) {
      return scene.open({ resolve, navigate });
    }
    scene.cancel();
    try {
      const target = await resolve();
      if (latest.current !== sequence || router.history.location !== origin) return false;
      await navigate(target);
    } catch {
      if (latest.current === sequence && router.history.location === origin)
        toast.error("没能读取终端所在的 Space，请重试。");
      return false;
    }
    return true;
  };
}
