// 滚动容器里的「在屏上」判定（SIGLA-2299）：嵌入群预览只在卡片滚进屏幕时拉取。
//
// 为什么不用列表的 viewability：交易屏 / outcome 详情是 ScrollView（不是列表）。这里把滚动容器的
// scrollY 与视口高度放进一个极小的外部 store（`useSyncExternalStore`）：滚动事件只通知订阅者，
// 不让整棵交易面跟着重渲；卡片自己量 onLayout（相对于内容顶端的 y 与自身高度）再判相交。
import {
  createContext,
  useCallback,
  useContext,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from "react-native";

export interface ScrollViewportBind {
  readonly onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  readonly onLayout: (event: LayoutChangeEvent) => void;
}

interface ViewportSnapshot {
  readonly scrollY: number;
  readonly height: number;
}

interface ViewportStore {
  getSnapshot: () => ViewportSnapshot;
  subscribe: (listener: () => void) => () => void;
}

const ScrollViewportContext = createContext<ViewportStore | null>(null);
const ZERO: ViewportSnapshot = { scrollY: 0, height: 0 };

/** 可变滚动状态（类实例而不是 ref / state 字段：事件回调里改它不触发整棵树重渲，只通知订阅者）。 */
class ScrollViewportStore implements ViewportStore {
  private snapshot: ViewportSnapshot = ZERO;
  private readonly listeners = new Set<() => void>();

  readonly getSnapshot = () => this.snapshot;

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  setScroll(scrollY: number): void {
    if (scrollY === this.snapshot.scrollY) return;
    this.snapshot = { ...this.snapshot, scrollY };
    this.emit();
  }

  setHeight(height: number): void {
    if (height === this.snapshot.height) return;
    this.snapshot = { ...this.snapshot, height };
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

/**
 * 包住滚动容器：`children` 收到要挂到 ScrollView 上的 `onScroll` / `onLayout`（`onLayout` 仍会转给
 * 传入的 `onLayout`，交易面用它量视口 / 下单卡高度）。
 */
export function ScrollViewportProvider({
  onLayout,
  children,
}: {
  readonly onLayout?: ((event: LayoutChangeEvent) => void) | undefined;
  readonly children: (bind: ScrollViewportBind) => ReactNode;
}) {
  const [store] = useState(() => new ScrollViewportStore());
  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      store.setScroll(event.nativeEvent.contentOffset.y);
    },
    [store],
  );
  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      store.setHeight(event.nativeEvent.layout.height);
      onLayout?.(event);
    },
    [store, onLayout],
  );

  return (
    <ScrollViewportContext.Provider value={store}>
      {children({ onScroll: handleScroll, onLayout: handleLayout })}
    </ScrollViewportContext.Provider>
  );
}

/**
 * 量一块内容的位置并判它是否与滚动视口相交。没有 Provider（卡片在非滚动容器里）时恒可见——
 * 不做「量不到就不拉」的静默失败。
 */
export function useViewportVisibility(): {
  readonly onLayout: (event: LayoutChangeEvent) => void;
  readonly visible: boolean;
} {
  const store = useContext(ScrollViewportContext);
  const [box, setBox] = useState<{ y: number; height: number }>({ y: 0, height: 0 });
  const snapshot = useSyncExternalStore(
    store?.subscribe ?? NO_SUBSCRIBE,
    store?.getSnapshot ?? ZERO_SNAPSHOT,
  );
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    setBox((current) => (current.y === y && current.height === height ? current : { y, height }));
  }, []);
  if (store === null) return { onLayout, visible: true };
  const visible =
    box.height > 0 &&
    box.y < snapshot.scrollY + snapshot.height &&
    box.y + box.height > snapshot.scrollY;
  return { onLayout, visible };
}

const NO_SUBSCRIBE = () => () => undefined;
const ZERO_SNAPSHOT = () => ZERO;
