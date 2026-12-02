import type { LayoutNode } from "@sigo/layout/contract";
import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

import { canRunShortcut, consumeFocusKey } from "./shortcuts.ts";
import { MIN_PANE_PIXELS, dragWeights, pairPercent, type DragStart } from "./split-weights.ts";
import { minimumViewportSize } from "./terminal-viewport.ts";

// 窗格区的布局树：row / column 按 flex 权重分空间，相邻窗格之间是一根可拖动的分隔线。
// 拖动过程中只改本地草稿，松手才交给 onResize 写回一次（resize-split）。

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

/** 读实际主轴。窄屏下 row 也可能纵向排列。 */
export function measureDivider(divider: HTMLElement) {
  const before = divider.previousElementSibling;
  const after = divider.nextElementSibling;
  const parent = divider.parentElement;
  if (!before || !after || !parent) return undefined;
  const vertical = getComputedStyle(parent).flexDirection.startsWith("column");
  const size = (element: Element) => {
    const box = element.getBoundingClientRect();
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
    // 同向嵌套的各子树继续按自己的权重分配，保住最先触到下限的一侧。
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

interface TreeProps {
  node: LayoutNode;
  expanded: string | undefined;
  /** 写回不可用（布局没读到、上一次改动未确认）时不让拖。 */
  resizeDisabled: boolean;
  onResize: (resize: SplitResize) => void;
  onAdjust: (target: DividerTarget, element: HTMLElement) => boolean;
  preview: SplitPreview | undefined;
  renderPane: (node: LayoutNode) => ReactNode;
}

export function LayoutTree(props: TreeProps) {
  const { node, expanded, renderPane } = props;
  const hidden = !!expanded && !containsPane(node, expanded);
  if (node.type === "row" || node.type === "column")
    return <LayoutBranch {...props} hidden={hidden} />;
  return (
    <div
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
  const { node, expanded, resizeDisabled, onResize, onAdjust, preview } = props;
  const children = node.children ?? [];
  const stored = children.map((child) => child.size?.weight ?? 1);
  // 草稿只在布局里这组权重没变时有效：写回成功后新快照带来新权重，草稿自然失效，不会闪回旧比例。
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
  orientation,
  weights,
  disabled,
  preview,
  onAdjust,
  onDraft,
  onCommit,
}: {
  index: number;
  /** 分隔线本身的走向：row 里是竖线，column 里是横线。 */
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
    const measured = measureDivider(event.currentTarget);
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
      className="layout-divider"
      data-divider-index={index}
      role="separator"
      aria-label="调整窗格大小"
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
