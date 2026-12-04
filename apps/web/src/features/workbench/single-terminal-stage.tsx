import type { LayoutNode } from "@sigo/layout/contract";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { tabKey } from "./canvas-stage.ts";
import { useCanvasStage } from "./use-canvas-stage.ts";

// Single-canvas stage for a standalone terminal page (ADR-0028): shares the same stage and layout engine as the workbench main area, with only one Pane.
// The terminal renders on this single canvas instead of creating a separate canvas and GL device per page (SIGO-295).

const PAGE_SPACE = "terminal-page";
const PAGE_PANE = "terminal-page";
const PAGE_ROOT: LayoutNode = { id: PAGE_PANE, type: "block" };

export function SingleTerminalStage({
  terminal,
  children,
}: {
  /** Terminal (address) on this page: switching terminals swaps the tab key. */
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
      data-canvas-stage={stage ? "" : undefined}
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
