import type { LayoutNode } from "@sigo/layout/contract";
import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

import type { CanvasStage, TabKey } from "./canvas-stage.ts";
import { canRunShortcut, consumeFocusKey } from "./shortcuts.ts";
import { MIN_PANE_PIXELS, dragWeights, pairPercent, type DragStart } from "./split-weights.ts";
import { minimumViewportSize } from "./terminal-viewport.ts";

// Layout tree for the pane area: row / column split space by flex weight, with a draggable divider between adjacent panes.
// Only local draft state changes during drag; onResize is committed once on release (resize-split).
// Single canvas (SIGO-286, `engine`): card and divider positions are computed by the layout engine and written directly to elements (branch elements have no box);
// drag drafts are forwarded synchronously to the engine in pointermove so cards, canvas, and rows/columns reflow on the same frame.

export interface SplitResize {
  splitId: string;
  sizes: { id: string; weight: number }[];
}

export interface DividerTarget {
  splitId: string;
  index: number;
}

export interface SplitPreview extends DividerTarget {
  offset: number;
  vertical: boolean;
}

export function focusedDivider(node: LayoutNode, paneId: string): DividerTarget | undefined {
  if (node.type !== "row" && node.type !== "column") return;
  const children = node.children ?? [];
  const index = children.findIndex((child) => containsPane(child, paneId));
  const child = children[index];
  if (!child) return;
  return (
    focusedDivider(child, paneId) ??
    (children.length > 1 ? { splitId: node.id, index: Math.max(0, index - 1) } : undefined)
  );
}

/** Element bounding box; when laid out by the engine, branch elements have no box (display: contents), so take the union of their children. */
function boxOf(element: Element): { width: number; height: number } {
  const box = element.getBoundingClientRect();
  if (box.width || box.height || getComputedStyle(element).display !== "contents") return box;
  const boxes = Array.from(element.children, (child) => child.getBoundingClientRect()).filter(
    (child) => child.width || child.height,
  );
  if (!boxes.length) return box;
  const left = Math.min(...boxes.map((child) => child.left));
  const top = Math.min(...boxes.map((child) => child.top));
  const right = Math.max(...boxes.map((child) => child.right));
  const bottom = Math.max(...boxes.map((child) => child.bottom));
  return { width: right - left, height: bottom - top };
}

/** Read actual main axis; a row may also stack vertically on narrow screens. */
export function measureDivider(divider: HTMLElement) {
  const before = divider.previousElementSibling;
  const after = divider.nextElementSibling;
  const parent = divider.parentElement;
  if (!before || !after || !parent) return undefined;
  const vertical = getComputedStyle(parent).flexDirection.startsWith("column");
  const size = (element: Element) => {
    const box = boxOf(element);
    return vertical ? box.height : box.width;
  };
  function minimum(node: Element): number {
    if (node.classList.contains("layout-leaf")) {
      const viewport = node.querySelector<HTMLElement>(".terminal-viewport");
      if (!viewport || !size(viewport)) return MIN_PANE_PIXELS;
      return Math.max(
        MIN_PANE_PIXELS,
        size(node) - size(viewport) + minimumViewportSize(viewport, vertical),
      );
    }
    const children = Array.from(node.children).filter(
      (child) => child.matches(".layout-branch, .layout-leaf") && size(child) > 0,
    );
    if (!children.length) return MIN_PANE_PIXELS;
    if (vertical !== getComputedStyle(node).flexDirection.startsWith("column"))
      return Math.max(...children.map(minimum));
    // Same-axis nested subtrees keep allocating by their own weights, preserving the side that hits its minimum first.
    const total = children.reduce((sum, child) => sum + size(child), 0);
    return (
      size(node) -
      total +
      total * Math.max(...children.map((child) => minimum(child) / size(child)))
    );
  }
  return {
    vertical,
    before: size(before),
    after: size(after),
    minBefore: minimum(before),
    minAfter: minimum(after),
  };
}

/** Single-canvas layout engine and the tab this tree belongs to. */
export interface TreeEngine {
  stage: CanvasStage;
  tab: TabKey;
}

interface TreeProps {
  node: LayoutNode;
  engine?: TreeEngine | undefined;
  expanded: string | undefined;
  /** Disable dragging when write-back is unavailable (layout not loaded or previous edit unconfirmed). */
  resizeDisabled: boolean;
  onResize: (resize: SplitResize) => void;
  onAdjust: (target: DividerTarget, element: HTMLElement) => boolean;
  preview: SplitPreview | undefined;
  renderPane: (node: LayoutNode) => ReactNode;
}

export function LayoutTree(props: TreeProps) {
  const { node, expanded, renderPane, engine } = props;
  const hidden = !!expanded && !containsPane(node, expanded);
  if (node.type === "row" || node.type === "column")
    return <LayoutBranch {...props} hidden={hidden} />;
  return (
    <div
      ref={
        engine &&
        ((element) => {
          engine.stage.registerLeaf(engine.tab, node.id, element);
          return () => engine.stage.registerLeaf(engine.tab, node.id, null);
        })
      }
      className="layout-leaf"
      data-layout-pane={node.id}
      tabIndex={-1}
      hidden={hidden}
      style={grow(node.size?.weight)}
    >
      {renderPane(node)}
    </div>
  );
}

function grow(weight: number | undefined) {
  return typeof weight === "number" && weight > 0 ? { flexGrow: weight } : undefined;
}

function LayoutBranch({ hidden, ...props }: TreeProps & { hidden: boolean }) {
  const { node, expanded, resizeDisabled, onResize, onAdjust, preview, engine } = props;
  const children = node.children ?? [];
  const stored = children.map((child) => child.size?.weight ?? 1);
  // Draft stays valid only while these weights in layout are unchanged: a new snapshot after write-back brings new weights and invalidates the draft without flashing old ratios.
  const base = JSON.stringify(children.map((child) => [child.id, child.size?.weight ?? null]));
  const [draft, setDraft] = useState<{ base: string; weights: number[] }>();
  const weights = draft?.base === base ? draft.weights : stored;

  function commit(next: readonly number[]) {
    if (next.every((weight, index) => weight === stored[index])) return;
    onResize({
      splitId: node.id,
      sizes: children.map((child, index) => ({ id: child.id, weight: next[index] ?? 1 })),
    });
  }

  return (
    <div
      className={`layout-branch layout-${node.type}`}
      data-layout-split={node.id}
      hidden={hidden}
      style={grow(node.size?.weight)}
    >
      {children.map((child, index) => {
        const weight = weights[index];
        const sized: LayoutNode =
          weight === undefined ? child : { ...child, size: { ...child.size, weight } };
        return [
          index > 0 && !expanded && (
            <SplitDivider
              key={`divider:${child.id}`}
              index={index - 1}
              engine={engine && { ...engine, splitId: node.id }}
              orientation={node.type === "row" ? "vertical" : "horizontal"}
              weights={weights}
              disabled={resizeDisabled}
              preview={
                preview?.splitId === node.id && preview.index === index - 1 ? preview : undefined
              }
              onAdjust={(element) => onAdjust({ splitId: node.id, index: index - 1 }, element)}
              onDraft={(next) => setDraft({ base, weights: next })}
              onCommit={commit}
            />
          ),
          <LayoutTree key={child.id} {...props} node={sized} />,
        ];
      })}
    </div>
  );
}

function SplitDivider({
  index,
  engine,
  orientation,
  weights,
  disabled,
  preview,
  onAdjust,
  onDraft,
  onCommit,
}: {
  index: number;
  engine: (TreeEngine & { splitId: string }) | undefined;
  /** Divider orientation: vertical line inside a row, horizontal line inside a column. */
  orientation: "vertical" | "horizontal";
  weights: readonly number[];
  disabled: boolean;
  preview: SplitPreview | undefined;
  onAdjust: (element: HTMLElement) => boolean;
  onDraft: (weights: number[]) => void;
  onCommit: (weights: readonly number[]) => void;
}) {
  const drag = useRef<{ start: DragStart; pointer: number; vertical: boolean; latest: number[] }>(
    undefined,
  );
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (disabled || event.button !== 0) return;
    const measured = engine
      ? engine.stage.dragStart(engine.tab, engine.splitId, index)
      : measureDivider(event.currentTarget);
    if (!measured) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      vertical: measured.vertical,
      start: { index, weights, ...measured },
      pointer: measured.vertical ? event.clientY : event.clientX,
      latest: [...weights],
    };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current) return;
    const pointer = current.vertical ? event.clientY : event.clientX;
    current.latest = dragWeights(current.start, pointer - current.pointer);
    // Single canvas: pass synchronously to the layout engine first (cards, canvas, and rows/columns update this frame); React draft only feeds screen-reader values.
    engine?.stage.setDraft(engine.tab, engine.splitId, current.latest);
    onDraft(current.latest);
  }

  function onPointerEnd() {
    const current = drag.current;
    drag.current = undefined;
    if (current) onCommit(current.latest);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (
      disabled ||
      event.key !== "Enter" ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.repeat ||
      !canRunShortcut(event.nativeEvent) ||
      !onAdjust(event.currentTarget)
    )
      return;
    consumeFocusKey(event.nativeEvent);
    event.stopPropagation();
  }

  return (
    <div
      ref={
        engine &&
        ((element) => {
          engine.stage.registerDivider(engine.tab, engine.splitId, index, element);
          return () => engine.stage.registerDivider(engine.tab, engine.splitId, index, null);
        })
      }
      className="layout-divider"
      data-divider-index={index}
      role="separator"
      aria-label="Resize pane"
      aria-orientation={orientation}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pairPercent(weights, index)}
      aria-disabled={disabled || undefined}
      aria-keyshortcuts="Enter"
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onKeyDown={onKeyDown}
    >
      {preview && (
        <span
          aria-hidden="true"
          className="layout-divider-preview"
          style={{ translate: preview.vertical ? `0 ${preview.offset}px` : `${preview.offset}px` }}
        />
      )}
    </div>
  );
}

export function findPane(node: LayoutNode, paneId: string): LayoutNode | undefined {
  if (node.type === "row" || node.type === "column") {
    for (const child of node.children ?? []) {
      const found = findPane(child, paneId);
      if (found) return found;
    }
    return undefined;
  }
  return node.id === paneId ? node : undefined;
}

export function containsPane(node: LayoutNode, paneId: string): boolean {
  return findPane(node, paneId) !== undefined;
}
