// 「跳 Trade 并定位到持仓面板」的信号载体（SIGLA-786）—— 与 `tabScrollToTop.tsx` 同形（壳内 UI
// 信号，不是 domain event），单槽而非按 tab 分槽：目标固定是 Trade 的持仓面板，Bot 回报卡片
// （`screens/bot/chat/cards/botCardHref`，SIGLA-1654）是唯一发信方，perps 面是唯一收信方。
//
// Trade 是 ADR-0130 常驻屏，`PerpsTradeSurface` 在 kind 停留 perps 期间不随 tab 切换而
// 卸载（`TradeScreenBody` 只在 perps/spot 两种 `targetKind` 之间切换时才重挂子树），故发信侧
// 调用 `requestTradePositionsScroll()` 时目标槽多半已注册好，直接触发即可；未注册（如首次冷启动
// kind 还没跑到 perps）时是 no-op——那正是「还没什么可滚」，不是错误，与 `tabScrollToTop` 同一个
// 容错口径。
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";

type ScrollToPositions = () => void;

const TradePositionsScrollIntentContext = createContext<RefObject<ScrollToPositions | null> | null>(
  null,
);

export function TradePositionsScrollIntentProvider({ children }: { children: ReactNode }) {
  const slot = useRef<ScrollToPositions | null>(null);
  return (
    <TradePositionsScrollIntentContext.Provider value={slot}>
      {children}
    </TradePositionsScrollIntentContext.Provider>
  );
}

/** 收信端（`PerpsTradeSurface`）：把持仓面板的滚动动作接上这一槽。挂载期注册、卸载期摘掉。 */
export function useRegisterTradePositionsScrollTarget(scrollToPositions: ScrollToPositions): void {
  const slotRef = useContext(TradePositionsScrollIntentContext);
  useEffect(() => {
    if (slotRef === null) return;
    slotRef.current = scrollToPositions;
    return () => {
      if (slotRef.current === scrollToPositions) slotRef.current = null;
    };
  }, [slotRef, scrollToPositions]);
}

/** 发信端（Bot 回报卡片）：槽里没东西时 no-op。 */
export function useRequestTradePositionsScroll(): () => void {
  const slotRef = useContext(TradePositionsScrollIntentContext);
  return () => slotRef?.current?.();
}
