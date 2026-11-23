/**
 * outcomeActiveStore —— outcome「当前活跃 slug」的 canonical 真值（ADR-0018/0029）。
 *
 * 平台中立：存 OutcomeSlug 字符串，不依赖 web 路由。React-free（application 层）。
 * Web 端由 useTradeUrlSync 双向同步 URL。
 */
import { createStore } from "zustand/vanilla";

export type SelectIntent = "push" | "replace";

interface ActiveOutcomeState {
  readonly slug: string | null;
  readonly intent: SelectIntent;
}

export const outcomeActiveStore = createStore<ActiveOutcomeState>(() => ({
  slug: null,
  intent: "push",
}));

/** 唯一写入口：切到 outcome slug（null 重置；replace 标记自愈纠正）。 */
export function selectOutcomeCoin(slug: string | null, opts?: { replace?: boolean }): void {
  if (outcomeActiveStore.getState().slug === slug) return;
  outcomeActiveStore.setState({ slug, intent: opts?.replace ? "replace" : "push" });
}

/** 命令式订阅（useTradeUrlSync 出向用）。 */
export function subscribeActiveOutcomeCoin(
  listener: (state: { slug: string; intent: SelectIntent }) => void,
): () => void {
  return outcomeActiveStore.subscribe((state) => {
    if (state.slug !== null) listener({ slug: state.slug, intent: state.intent });
  });
}

/** 当前活跃 slug（非 React 命令式读，useTradeUrlSync 等副作用层用）。 */
export function getActiveOutcomeCoin(): string | null {
  return outcomeActiveStore.getState().slug;
}
