/**
 * lastTradeMarket —— 「上次访问的交易市场」**导航记忆**（SIGLA-1089，对齐官方 `/trade` 回上次市场）。
 *
 * 只记「最后一次落地且已解析为合法市场的交易页 coin 串」（URL splat 形态：perp `BTC` / spot
 * `PURR/USDC` / HIP-3 `xyz:SPCX` / outcome slug），只决定**客户端**入口 href 与兜底 redirect
 * 的目标。🔴 它**不是** activeMarket 真值、也不回写任何 context store——落地后照旧由 URL adapter
 * → 各 context store 接管（ADR-0018 禁 app 全局 activeMarket 单例，本模块不构成第二真相源）。
 *
 * 写入方只有交易页 kind 绑定件（`useRememberTradeMarket`），非法 coin 自愈前不会落盘。
 * server / prerender 路径（landing CTA、`$locale` 兜底）不走这里，继续用 `defaultTradeLink`
 * ——它们读 localStorage 会水合不一致。
 *
 * 模块保持 server-safe：只 import react 与 `appEntry`，storage 访问全程 `typeof window` + try/catch。
 */
import { useSyncExternalStore } from "react";

import { DEFAULT_TRADE_COIN, tradeLink } from "./appEntry";

export const LAST_TRADE_MARKET_STORAGE_KEY = "sigla.lastTradeMarket";

const MAX_COIN_LENGTH = 128;

/**
 * localStorage 是用户可写面：值要原样进 URL splat，挡掉会把入口改道到交易页之外的形态
 * （空白 / 前导 `/` / `.` `..` 段）。coin 是否在活 universe 不在此校验——交给 owning context
 * 的 reconciler 自愈（与 `parseTradeCoin` 同口径的 lenient）。
 */
function isValidStoredCoin(value: string | null): value is string {
  if (value === null || value === "" || value.length > MAX_COIN_LENGTH) return false;
  if (/\s/.test(value) || value.startsWith("/")) return false;
  return value.split("/").every((segment) => segment !== "." && segment !== "..");
}

function readStoredCoin(): string | null {
  // 预渲染（构建期 SSR）无 window：无记忆可读。
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LAST_TRADE_MARKET_STORAGE_KEY);
    return isValidStoredCoin(raw) ? raw : null;
  } catch {
    // 隐私模式 / storage 被禁：退化成「恒回默认市场」，不崩。
    return null;
  }
}

/** 上次访问的合法交易市场；无记录 / 坏值 / storage 不可用 → `DEFAULT_TRADE_COIN`。 */
export function readLastTradeMarket(): string {
  return readStoredCoin() ?? DEFAULT_TRADE_COIN;
}

const listeners = new Set<() => void>();

/** 记下已解析的合法市场（URL splat 形态）。同值 / 坏值 no-op。 */
export function rememberTradeMarket(coin: string): void {
  if (typeof window === "undefined" || !isValidStoredCoin(coin)) return;
  if (readStoredCoin() === coin) return;
  try {
    window.localStorage.setItem(LAST_TRADE_MARKET_STORAGE_KEY, coin);
  } catch {
    // 写不进去不影响本次导航，下次入口回默认市场。
    return;
  }
  for (const listener of listeners) listener();
}

/**
 * 记忆的市场已解析不出（outcome 到期下架、换网后不存在）→ 清掉，入口回落默认市场。
 * perp / spot 不需要：它们的 reconciler 自愈到合法市场后会被 `rememberTradeMarket` 覆盖；
 * outcome 解析不到是**离开交易页**回列表，没有后继合法市场来覆盖，不清就会让入口一直落列表页。
 * 只在记忆正是该 coin 时清，别的合法记忆不动。
 */
export function forgetTradeMarket(coin: string): void {
  if (typeof window === "undefined" || readStoredCoin() !== coin) return;
  try {
    window.localStorage.removeItem(LAST_TRADE_MARKET_STORAGE_KEY);
  } catch {
    return;
  }
  for (const listener of listeners) listener();
}

/** 订阅记忆变化：本标签写入 + 其他标签页改写（`storage` 事件）。 */
export function subscribeLastTradeMarket(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === LAST_TRADE_MARKET_STORAGE_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * 客户端「进交易页」落点：`/{locale}/trade/{上次市场}`（非 React 调用点：路由 `beforeLoad`）。
 * locale 由调用点持有（SIGLA-358 不变量同 `defaultTradeLink`：目标是最终路径，不经 `/{locale}` 中转）。
 */
export function lastTradeLink(locale: string) {
  return tradeLink(locale, readLastTradeMarket());
}

/**
 * `lastTradeLink` 的 React 订阅版：交易页内切币后顶栏 / 抽屉 Trade 的 href 即时跟上。
 * 快照是 string ⇒ 按值稳定；server snapshot 恒默认市场，水合后首帧即读到真值。
 */
export function useLastTradeLink(locale: string) {
  const coin = useSyncExternalStore(
    subscribeLastTradeMarket,
    readLastTradeMarket,
    () => DEFAULT_TRADE_COIN,
  );
  return tradeLink(locale, coin);
}
