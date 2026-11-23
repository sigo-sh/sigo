import { useEffect, useEffectEvent } from "react";
import { useStore } from "zustand";

import {
  outcomeActiveStore,
  subscribeActiveOutcomeCoin,
  type SelectIntent,
} from "../../application/outcomeActiveStore";

/** 当前活跃 outcome slug（React 订阅版，组件用）。 */
export function useActiveOutcomeCoin(): string | null {
  return useStore(outcomeActiveStore, (s) => s.slug);
}

/**
 * 出向订阅活跃 slug 的变化（web URL 同步用）：挂载期间每次选中非空 slug 都回调 `listener`。
 * listener 经 `useEffectEvent` 取最新一次渲染的闭包，换引用不重订。
 */
export function useActiveOutcomeCoinSubscription(
  listener: (state: { readonly slug: string; readonly intent: SelectIntent }) => void,
): void {
  const onChange = useEffectEvent(listener);
  useEffect(() => subscribeActiveOutcomeCoin((state) => onChange(state)), []);
}
