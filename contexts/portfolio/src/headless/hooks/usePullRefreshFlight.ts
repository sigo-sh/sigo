import { useRef, useState } from "react";

/** 用户手势（下拉刷新）的一次在飞状态。 */
export interface PullRefreshFlight {
  /** 触发一发手势刷新；上一发还没落地时是 no-op（单飞）。 */
  readonly refresh: () => Promise<unknown>;
  /** 手势刷新在飞（受控转圈用）。 */
  readonly isRefreshing: boolean;
}

/**
 * 手势刷新的单飞 + 受控转圈（SIGLA-642）。各手势通道（账户摘要 / 历史表）共用这一处。
 *
 * 🔒 **单飞判据只能是「上一发手势还没落地」，不能是「任一来源 query 在飞」**：后者会把
 * **后台轮询**也算成刷新中——`useAccountSummary` 在 WS 断线时是 5s 轮询、spot 余额是 60s
 * 轮询——于是恰恰在最需要手动刷新的时候，下拉有很大概率变成「圈转了一下、一条请求都没发」
 * 的静默 no-op。
 *
 * 🔒 **转圈取同一个手势生命周期**（由 Promise 落地关闭，**不是计时器**）：它比任何单条 query
 * 的 `isRefetching` 都准——报不出重取标记的来源（WS 驱动的 perps 账户风险、只发布 refetch 的
 * outcome universe）也被它覆盖，圈不会比请求先停；反过来后台轮询也不会无端把圈点亮。
 */
export function usePullRefreshFlight(run: () => Promise<unknown>): PullRefreshFlight {
  const [isRefreshing, setIsRefreshing] = useState(false);
  // 重入守卫读 ref 而不是渲染期 state：同一个闭包在重渲染前被连点两次时 state 还是旧值。
  const inFlightRef = useRef(false);

  const refresh = () => {
    if (inFlightRef.current) return Promise.resolve();
    inFlightRef.current = true;
    setIsRefreshing(true);
    // 失败也要回到可再拉的状态；成败由各来源自己的读状态去说，不在这里解释。
    return run().finally(() => {
      inFlightRef.current = false;
      setIsRefreshing(false);
    });
  };

  return { refresh, isRefreshing };
}
