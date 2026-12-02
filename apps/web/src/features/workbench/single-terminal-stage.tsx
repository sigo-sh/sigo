import type { LayoutNode } from "@sigo/layout/contract";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { tabKey } from "./canvas-stage.ts";
import { useCanvasStage } from "./use-canvas-stage.ts";

// 单个终端页的单画布舞台（ADR-0028）：和工作台主区同一套舞台与布局引擎，只有一个窗格。终端画在这块画布上，
// 不再各自一块画布、各自一个 GL 设备（SIGO-295）。

const PAGE_SPACE = "terminal-page";
const PAGE_PANE = "terminal-page";
const PAGE_ROOT: LayoutNode = { id: PAGE_PANE, type: "block" };

export function SingleTerminalStage({
  terminal,
  children,
}: {
  /** 页面上的终端（地址）：换终端时换一个标签键。 */
  terminal: string;
  children: ReactNode;
}) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const stage = useCanvasStage(element);
  const tree = useRef<HTMLDivElement>(null);
  const leaf = useRef<HTMLDivElement>(null);
  const key = tabKey(PAGE_SPACE, terminal);
  useLayoutEffect(() => {
    const treeElement = tree.current;
    if (!stage || !treeElement) return;
    stage.setTab(key, {
      root: PAGE_ROOT,
      expanded: undefined,
      presented: true,
      element: treeElement,
    });
    stage.registerLeaf(key, PAGE_PANE, leaf.current);
    return () => {
      stage.registerLeaf(key, PAGE_PANE, null);
      stage.removeTab(key);
    };
  }, [stage, key]);
  return (
    <div
      ref={setElement}
      className="workspace-stage terminal-page-stage"
      data-canvas-stage={stage ? stage.surface.thread : undefined}
    >
      <div
        ref={tree}
        className="workspace-tree"
        data-scene-space={PAGE_SPACE}
        data-scene-tab={terminal}
        data-engine-layout=""
      >
        <div ref={leaf} className="layout-leaf" data-layout-pane={PAGE_PANE}>
          {children}
        </div>
      </div>
    </div>
  );
}
