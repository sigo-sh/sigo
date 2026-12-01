import { createContext, use, useEffect, useRef } from "react";

import type { WindowSceneTarget, WindowWorkspaceTarget } from "./window-scene.ts";

/** 入口只提供观察候选。点击创建的导航票据仍是唯一能发布、接管或标记已读的入口。 */
export class SceneHints {
  readonly #listeners = new Set<() => void>();
  readonly #visible = new Map<Element, WindowSceneTarget>();
  readonly #explicit = new Map<"focus" | "hover", { node: Element; target: WindowSceneTarget }>();
  #snapshot: readonly WindowSceneTarget[] = [];
  snapshot = () => this.#snapshot;
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  #update() {
    const targets = [...this.#explicit.values()]
      .toReversed()
      .filter(({ node }) => node.isConnected)
      .map(({ target }) => target);
    targets.push(...this.#visible.values());
    if (JSON.stringify(targets) === JSON.stringify(this.#snapshot)) return;
    this.#snapshot = targets;
    for (const listener of this.#listeners) listener();
  }
  isExplicit(target: WindowSceneTarget) {
    return [...this.#explicit.values()].some((entry) => entry.target === target);
  }
  entry(target: WindowSceneTarget) {
    const change = (kind: "focus" | "hover", node?: Element) => {
      this.#explicit.delete(kind);
      if (node) this.#explicit.set(kind, { node, target });
      this.#update();
    };
    return {
      onPointerEnter: (event: { currentTarget: Element }) => change("hover", event.currentTarget),
      onPointerLeave: () => change("hover"),
      onFocus: (event: { currentTarget: Element }) => change("focus", event.currentTarget),
      onBlur: () => change("focus"),
    };
  }
  watch(node: Element, target: WindowSceneTarget) {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) this.#visible.set(node, target);
      else this.#visible.delete(node);
      this.#update();
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      this.#visible.delete(node);
      this.#update();
    };
  }
}

export const SceneHintsContext = createContext<SceneHints | undefined>(undefined);
export const ScenePriority = createContext<WindowWorkspaceTarget | undefined>(undefined);
export const PausedSceneObservation = createContext(false);

/** 只有实际露在侧栏里的高优先级行进入空闲队列。 */
export function useInboxSceneHint(
  target: Extract<WindowSceneTarget, { kind: "terminal" }>,
  important: boolean,
) {
  const hints = use(SceneHintsContext);
  const ref = useRef<HTMLAnchorElement>(null);
  const { environmentId, coreId, address } = target.reference;
  useEffect(() => {
    if (important && ref.current && hints && typeof IntersectionObserver !== "undefined")
      return hints.watch(ref.current, {
        kind: "terminal",
        reference: { environmentId, coreId, address },
      });
  }, [important, hints, environmentId, coreId, address]);
  return { ref, ...hints?.entry(target) };
}
