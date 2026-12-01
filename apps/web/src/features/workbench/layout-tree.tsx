import type { LayoutNode } from "@sigo/layout/contract";
import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

import { dragWeights, pairPercent, type DragStart } from "./split-weights.ts";

// 窗格区的布局树：row / column 按 flex 权重分空间，相邻窗格之间是一根可拖动的分隔线。
// 拖动过程中只改本地草稿，松手才交给 onResize 写回一次（resize-split）。

export interface SplitResize {
  splitId: string;
  sizes: { id: string; weight: number }[];
}

interface TreeProps {
  node: LayoutNode;
  expanded: string | undefined;
  /** 写回不可用（布局没读到、上一次改动未确认）时不让拖。 */
  resizeDisabled: boolean;
  onResize: (resize: SplitResize) => void;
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
  const { node, expanded, resizeDisabled, onResize } = props;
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

/** 键盘调整一次挪动这一对总尺寸的 5%。 */
const KEY_STEP = 0.05;

function SplitDivider({
  index,
  orientation,
  weights,
  disabled,
  onDraft,
  onCommit,
}: {
  index: number;
  /** 分隔线本身的走向：row 里是竖线，column 里是横线。 */
  orientation: "vertical" | "horizontal";
  weights: readonly number[];
  disabled: boolean;
  onDraft: (weights: number[]) => void;
  onCommit: (weights: readonly number[]) => void;
}) {
  const drag = useRef<{ start: DragStart; pointer: number; vertical: boolean; latest: number[] }>(
    undefined,
  );
  const keyed = useRef<number[]>(undefined);

  /** 起拖时量分隔线两侧子节点；分组方向读实际布局（窄屏下 row 也会竖排）。 */
  function measure(divider: HTMLElement) {
    const before = divider.previousElementSibling;
    const after = divider.nextElementSibling;
    const parent = divider.parentElement;
    if (!before || !after || !parent) return undefined;
    const vertical = getComputedStyle(parent).flexDirection.startsWith("column");
    const size = (element: Element) => {
      const box = element.getBoundingClientRect();
      return vertical ? box.height : box.width;
    };
    return { vertical, start: { index, weights, before: size(before), after: size(after) } };
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (disabled || event.button !== 0) return;
    const measured = measure(event.currentTarget);
    if (!measured) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      ...measured,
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
    if (disabled) return;
    const measured = measure(event.currentTarget);
    if (!measured) return;
    const [less, more] = measured.vertical ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
    const direction = event.key === less ? -1 : event.key === more ? 1 : 0;
    if (!direction) return;
    event.preventDefault();
    const { before, after } = measured.start;
    keyed.current = dragWeights(measured.start, direction * KEY_STEP * (before + after));
    onDraft(keyed.current);
  }

  /** 键盘调整在松键时写回，按住连发也只写一次。 */
  function onKeyUp() {
    const next = keyed.current;
    keyed.current = undefined;
    if (next) onCommit(next);
  }

  return (
    // 可聚焦的 separator 是 ARIA 里的可交互控件（窗格分隔条），方向键调整大小。
    <div
      className="layout-divider"
      role="separator"
      aria-label="调整窗格大小"
      aria-orientation={orientation}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pairPercent(weights, index)}
      aria-disabled={disabled || undefined}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
    />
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
