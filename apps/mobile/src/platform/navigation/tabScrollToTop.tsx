// 「二次点击已激活的 tab ⇒ 回到内容顶部」的信号载体（SIGLA-605，iOS HIG 标准预期）。
//
// 这是**壳内 UI 信号**，不是 domain event——根 CLAUDE.md 裁决不做的是「内部 domain-event 总线」，
// 两者不要混谈：这里传的是「把当前这屏滚回顶」，既无领域含义、也不跨 context、不出 `apps/mobile`。
//
// 形态是 Context + ref 注册表，**按 tab name 分槽**：tab 屏在 NativeTabs 下冷启即全部挂载且
// **不卸载**（ADR-0157 Addendum 决策 7），全局单槽会被最后挂载的那个覆盖——按 name 分槽后，
// 每个 tab 的信号只会落到自己那屏。
//
// 槽内单值即可：prediction 的滚动容器住在子 tab 组件里、随子 tab 条件挂载，而每个 tab
// 同一时刻只有一个容器挂着；横滑 pager 邻页同时在场的（portfolio），非选中页传 `null` 不认领。切子 tab 时新件注册与旧件清理发生在同一次 commit，**清理按身份比对**
// （`get(tab) === scrollToTop` 才删）⇒ 两种 commit 顺序下留在槽里的都是新件，不靠「先清理后挂载」
// 这条隐含前提。
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import type { ScrollViewInstance } from "react-native";

import type { FlashListRef } from "../../ui";

/**
 * 底部目的地 tab 的 name（不含搜索钮的占格路由，SIGLA-2081） —— 与 `screens/navigation/TabsLayout` 的 `NAV_ITEMS`（也就是 `app/(tabs)/`
 * 下的路由文件名）同一套字面量。两边对不上 tsc 会红：`NAV_ITEMS` 以 `satisfies` 钉在本类型上。
 */
export type TabName = "bot" | "trade" | "prediction" | "portfolio";

/** 无参回调：`FlashList` 的 `scrollToOffset` 与 `ScrollView` 的 `scrollTo` 两种 API 的差异关在门内。 */
type ScrollToTop = () => void;

/**
 * 装的是 ref 本身而不是「注册表对象」：ref 对象的身份**永久稳定**，消费侧的 effect 依赖它就不会因为
 * Provider 重渲染而反复注册注销。
 */
const TabScrollToTopContext = createContext<RefObject<Map<TabName, ScrollToTop>> | null>(null);

export function TabScrollToTopProvider({ children }: { children: ReactNode }) {
  const slots = useRef<Map<TabName, ScrollToTop>>(new Map());
  return <TabScrollToTopContext.Provider value={slots}>{children}</TabScrollToTopContext.Provider>;
}

/**
 * 把本组件的主滚动容器接上 `tab` 这一槽。挂载期注册、卸载期摘掉。
 *
 * 多数消费点不直接用它——列表走 `useTabScrollToTopList`、滚动视图走 `useTabScrollToTopScrollView`，
 * 那两件把 ref 与回调一起造好。只有**已经持着 ref** 的消费点（`useMarketListScroll` 复用它自己那个）
 * 才落到本 hook。
 *
 * Provider 不在场时**整体 no-op**：屏在 tab 树之外单独渲染是合法的（单测直接渲屏），不该因为拿不到
 * 注册表就抛。
 *
 * `tab` 传 `null` = 本件此刻不认领任何槽（hook 不能条件调用，用它表达「在场但不接信号」）：横滑
 * pager 里选中页 ±1 同时挂着，只有选中页该接回顶信号。
 */
export function useRegisterTabScrollToTop(tab: TabName | null, scrollToTop: ScrollToTop): void {
  const slots = useContext(TabScrollToTopContext);
  useEffect(() => {
    if (slots === null || tab === null) return;
    const registry = slots.current;
    registry.set(tab, scrollToTop);
    return () => {
      // 按身份删：切子 tab 时若新件已先占了槽，这次清理什么都不该做。
      if (registry.get(tab) === scrollToTop) registry.delete(tab);
    };
  }, [slots, tab, scrollToTop]);
}

/** 列表型主滚动容器（`FlashList`）的接线：把 ref 挂到列表上即可。`tab` 为 `null` 见上。 */
export function useTabScrollToTopList<Item>(
  tab: TabName | null,
): RefObject<FlashListRef<Item> | null> {
  const ref = useRef<FlashListRef<Item>>(null);
  useRegisterTabScrollToTop(tab, () => ref.current?.scrollToOffset({ offset: 0, animated: true }));
  return ref;
}

/**
 * 滚动视图型主滚动容器（`ScrollView` / `FormScrollView`）的接线。类型参数给调用方指定具体把手类型
 * （如 `FormScrollViewRef`），本门只要求有 `scrollTo`。
 * `tab` 为 `null` 见上。
 */
export function useTabScrollToTopScrollView<Handle extends Pick<ScrollViewInstance, "scrollTo">>(
  tab: TabName | null,
): RefObject<Handle | null> {
  const ref = useRef<Handle>(null);
  useRegisterTabScrollToTop(tab, () => ref.current?.scrollTo({ y: 0, animated: true }));
  return ref;
}

/**
 * 发信号的那一端（`TabsLayout` 的 `tabPress` 监听用）。该 tab 当前没有容器注册（数据还在加载、该屏还没挂）时是
 * no-op——那正是「没东西可滚」，不是错误。
 */
export function useTabScrollToTop(): (tab: TabName) => void {
  const slots = useContext(TabScrollToTopContext);
  return (tab: TabName) => slots?.current.get(tab)?.();
}
