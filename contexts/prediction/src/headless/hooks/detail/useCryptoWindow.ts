/**
 * useCryptoWindow — 取一个 updown 窗口的**服务端事实**：Price to Beat + 生命周期四态判据。
 * ADR-0065 Addendum 9 / 票 05 / 票 06。
 *
 * **一个响应给两样东西** ⇒ 起始价与四态判据共用这一个 hook，分开取会重复请求（票 06 阻塞于本票的原因）。
 *
 * 🔴 **降级是一等公民**（PRD D-E 第 3 层 / US 24–26）：取不到就返回 `null`——壳显 `—`，
 * **图 / 盘口 / 下单全部照常**。这条依赖是官网未文档化的私有 BFF，它挂掉不该让整页跟着挂。
 * 故这里**不抛、不做 error 态**，`isError` 交给壳当「显 `—`」处理，绝不渲成「取数失败 + Retry」
 * （本仓前科：`/book` 404 被一把 catch 归为 error ⇒ 已结算市场显示永远点不成功的 Retry）。
 */
import { useQuery } from "@tanstack/react-query";

import { usePlatformRuntime } from "@sigla/runtime-registry";

import { projectCryptoWindow, type CryptoWindow } from "../../../domain/entities/CryptoWindow";
import { fetchCryptoWindowApi } from "../../../infrastructure/api/fetchCryptoWindowApi";

export interface UseCryptoWindowInput {
  /** 标的 ticker（`BTC`）；`null` = 认不出资产 ⇒ 不取数。 */
  readonly ticker: string | null;
  /** 窗口 variant（由 `windowVariantForCadence` 推出）；`null` = cadence 不支持 ⇒ 不取数。 */
  readonly variant: string | null;
  /** 窗口起点 ISO（由 `windowStartMs` 推出后转 ISO）；`null` ⇒ 不取数。 */
  readonly eventStartTime: string | null;
  /** 窗口终点 ISO（= Gamma `endDate`）；`null` ⇒ 不取数。 */
  readonly endDate: string | null;
  /** 窗口终点（ms）——用于把「未完成」再切成 live / awaiting 两半。 */
  readonly windowEndMs: number | null;
}

/**
 * 未结算窗口的轮询间隔（ms）。
 *
 * 起始价会**从 `null` 翻成有值**（窗口开始那一刻），`completed` 会翻成 `true`（结算那一刻）——
 * 两次翻转都必须被看见，否则页面会一直卡在「未开始」或「等待结算」。10s 对 5m 窗口 ≈ 3.3%。
 * **已结算后停轮询**（终局事实不会再变，代理那边也是长缓存 + immutable）。
 */
const UNSETTLED_POLL_MS = 10_000;

export function useCryptoWindow(input: UseCryptoWindowInput): CryptoWindow | null {
  const { ticker, variant, eventStartTime, endDate, windowEndMs } = input;
  const enabled =
    ticker !== null &&
    variant !== null &&
    eventStartTime !== null &&
    endDate !== null &&
    windowEndMs !== null;
  const { api } = usePlatformRuntime();

  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- api 是平台运行时注入的页面常量（API origin 页面生命周期内不变），不参与缓存身份
  const query = useQuery<CryptoWindow>({
    // `windowEndMs` **必须进 key**：它被 `queryFn` 用来定相位（已到期未结算 vs 直播态在服务端
    // 表示上完全一样，唯一判据就是窗口终点是否已过）⇒ 漏掉它，缓存会拿旧窗口终点投影出错误相位。
    queryKey: [
      "prediction",
      "crypto-window",
      ticker,
      variant,
      eventStartTime,
      endDate,
      windowEndMs,
    ],
    queryFn: async ({ signal }) => {
      const dto = await fetchCryptoWindowApi(api, {
        symbol: ticker!,
        variant: variant!,
        eventStartTime: eventStartTime!,
        endDate: endDate!,
        signal,
      });
      return projectCryptoWindow({
        openPrice: dto.openPrice,
        closePrice: dto.closePrice,
        completed: dto.completed,
        windowEndMs: windowEndMs!,
        nowMs: Date.now(),
      });
    },
    enabled,
    staleTime: UNSETTLED_POLL_MS,
    // 已结算 → 停轮询；其余每 10s 一次（等 openPrice / completed 翻转）。
    refetchInterval: (query) => (query.state.data?.phase === "settled" ? false : UNSETTLED_POLL_MS),
  });

  // 🔴 失败一律降级成 `null`，不往上抛 error 态——图 / 盘口 / 下单必须照常（US 24–26）。
  return query.data ?? null;
}
