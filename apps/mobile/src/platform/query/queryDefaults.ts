// 原生壳的 React Query 档位基线（SIGLA-714）——**传输层**的「网络与重试」，不画任何 UI。
//
// 此前 `RootLayout` 是 `new QueryClient()` 裸建，整个 App 吃 React Query 的浏览器默认值。
// 那套默认值在 RN 下有两处是错的，本文件逐条改掉并写明理由；没改的那几项也显式写出来，
// 因为「和默认值同值」与「没人想过」在代码里长得一模一样。
//
// 🔒 边界（与 SIGLA-672 分工）：本文件只定「网络与重试」。断线横幅 / 缓存降级 /「N 秒前的
// 数据」标注是产品层，归 SIGLA-672，本文件不碰。
// 🔒 `refetchOnWindowFocus` 的退订清单已下放各 context 的 `queryOptions`（SIGLA-654），
// **不得**在这里收回壳内——壳只定网络档，不定「哪些读吃 focus 信号」。
import type { DefaultOptions } from "@tanstack/react-query";

/** 可重试类错误的退避基数（第 n 次失败 ⇒ `BASE × 2 ⁿ`）。 */
const BASE_RETRY_DELAY_MS = 1_000;
/** 退避上限。与 `SharedInfoTransport` 的 `MAX_BACKOFF_MS` 同值，两层退避不至于量级打架。 */
const MAX_RETRY_DELAY_MS = 30_000;
/**
 * 429 的退避下限。HL 官方文档：「When rate limited, an address is allowed one request every
 * 10 seconds」——被限流后 1s / 2s / 4s 那三发**注定**全废，还各自再吃一次配额。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits
 */
const RATE_LIMITED_MIN_DELAY_MS = 10_000;
/** 5xx / 408 / 网络错误的重试上限（= 4 次尝试，与 React Query 默认的 `retry: 3` 同档）。 */
const MAX_RETRIES = 3;
/**
 * 429 的重试上限。限流意味着配额已经用光，多打只会把窗口推得更远；且 HL `/info` 这条路
 * 下面还垫着 `SharedInfoTransport` 自己的 429 背压窗口（含 `Retry-After`），这里再堆一轮
 * 长重试纯属两层叠加。留 1 次是给「限流窗口刚好在这 10s 内过去」那一档。
 */
const MAX_RATE_LIMITED_RETRIES = 1;

/**
 * 从任意错误里结构化取 HTTP 状态码。
 *
 * 🔴 **刻意不用 `instanceof`**：本仓同时装着 `ky@1.14.3`（funds / leaderboard）与 `ky@2.0.2`
 * （prediction / web），两份 `HTTPError` 是两个类，`instanceof` 只认自己那份 ⇒ 跨包必漏判。
 * `@nktkas/hyperliquid` 的 `HttpRequestError` 是第三种。三者都把原始 `Response` 挂在
 * `.response` 上，故按形状取——与 `SharedInfoTransport.isRateLimited` 同一手法。
 *
 * 返回 `undefined` = 压根没拿到响应（传输层失败：DNS / 断流 / 超时 / TLS）。
 */
function httpStatusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("response" in error)) return undefined;
  const response = (error as { readonly response?: unknown }).response;
  if (typeof response !== "object" || response === null || !("status" in response))
    return undefined;
  const status = (response as { readonly status?: unknown }).status;
  return typeof status === "number" ? status : undefined;
}

/**
 * 一个 HTTP 语义档 = 「还打几次」+「最短间隔」。两者绑在一起，**加档只改 `retryBucketOf` 一处**
 * ——`retry` 与 `retryDelay` 是同一张表的两列，分开写就会出现只改了一列的半档。
 */
interface RetryBucket {
  readonly maxRetries: number;
  readonly minDelayMs: number;
}

/** 暂时性失败：重打有意义，标准指数退避。 */
const TRANSIENT_BUCKET: RetryBucket = {
  maxRetries: MAX_RETRIES,
  minDelayMs: BASE_RETRY_DELAY_MS,
};
/** 限流：少打、慢打。 */
const RATE_LIMITED_BUCKET: RetryBucket = {
  maxRetries: MAX_RATE_LIMITED_RETRIES,
  minDelayMs: RATE_LIMITED_MIN_DELAY_MS,
};
/** 终局失败：请求本身就是错的，不打。 */
const TERMINAL_BUCKET: RetryBucket = { maxRetries: 0, minDelayMs: BASE_RETRY_DELAY_MS };

/** 这一条错误落哪一档（**按 HTTP 语义分档，不是统一数字**）。 */
function retryBucketOf(error: unknown): RetryBucket {
  const status = httpStatusOf(error);
  // 没有响应 ⇒ 传输层失败。移动网络下这是最常见也最该重试的一档（切基站 / 电梯 / 弱信号）。
  // 注意：**真正的断网不会走到这里**——`networkMode: "online"` + 已接 netinfo 的 `onlineManager`
  // 会把整条请求挂起（见 `queryOnlineStatus.ts`），而不是重试三轮再报错。
  if (status === undefined) return TRANSIENT_BUCKET;
  if (status === 429) return RATE_LIMITED_BUCKET;
  // 408 Request Timeout 与 5xx 同档：服务端侧的暂时性失败。
  if (status === 408 || status >= 500) return TRANSIENT_BUCKET;
  // 其余 4xx（400 / 401 / 403 / 404 / 422…）= 请求本身有问题，重打三次只是白烧配额。
  // HL 有 IP 侧 1200 weight/min 与地址侧的累计配额，浪费是有代价的（文档见上）。
  return TERMINAL_BUCKET;
}

/** `QueryClient` 的 `retry`。导出供单测直接断言分档，不必绕 observer。 */
export function retryQuery(failureCount: number, error: Error): boolean {
  return failureCount < retryBucketOf(error).maxRetries;
}

/**
 * `QueryClient` 的 `retryDelay`。
 *
 * 🔒 **刻意不在这里解析 `Retry-After`**：HL `/info` 那条路的 `Retry-After` 已经由
 * `SharedInfoTransport` 消费（它自带背压窗口 + `InfoTransportHealth`）。在 React Query 层再
 * 解析一次，等于对同一个信号造第二个权威源，两层各退各的。本层只做与协议无关的退避。
 *
 * ⚠️ `failureCount` 在被调用时是**已失败次数 - 1**（首次失败传 0，见 query-core `retryer.ts`），
 * 故指数从 2⁰ 起算：1s / 2s / 4s…
 */
export function retryDelay(failureCount: number, error: Error): number {
  const floor = httpStatusOf(error) === 429 ? RATE_LIMITED_MIN_DELAY_MS : BASE_RETRY_DELAY_MS;
  const backoff = BASE_RETRY_DELAY_MS * 2 ** failureCount;
  return Math.min(Math.max(floor, backoff), MAX_RETRY_DELAY_MS);
}

/**
 * 原生壳 `QueryClient` 的 `defaultOptions`。逐项理由见下方注释——**每一项都是有意选的**，
 * 包括那几项「与 React Query 默认同值」的。
 */
export const mobileQueryDefaults: DefaultOptions = {
  queries: {
    /**
     * `"online"`（= React Query 默认值，但在本壳之前是个空壳）。
     *
     * 它的联网判定全部来自 `onlineManager`，而 RN 下 `onlineManager` 装不上浏览器的
     * `online` / `offline` 事件 ⇒ 不接 netinfo 时**恒为 online**，这一档形同没写。
     * `queryOnlineStatus.ts` 接上之后它才开始兑现语义：真断网时请求**挂起**（`fetchStatus:
     * "paused"`）等网络回来，而不是发出去、失败、再按「服务器错误」退避重试三轮。
     *
     * 不选 `"offlineFirst"` / `"always"`：读的权威源是 HL / Polymarket，本壳没有离线缓存层，
     * 断网时打出去的请求**注定**失败，唯一效果是烧电和烧配额。
     */
    networkMode: "online",
    retry: retryQuery,
    retryDelay,
    /**
     * `0`（= React Query 默认值）。
     *
     * 🔒 ADR-0083：HL 是金融权威源、客户端直连。账户金融态（仓位 / 余额 / 订单 / 保证金 /
     * PnL）的 `staleTime` **必须留 0**，任何抬高都会让用户看着一份自己都不知道多旧的钱数。
     * 抬高只准**逐 query** 发生在公共慢变数据上（universe / meta / assetLogo manifest），
     * 那些 `queryOptions` 各自已经写了自己的 `staleTime`，不需要壳给。
     *
     * 换言之：这一档写 `0` 不是「没想好」，而是「默认最保守，放宽是 opt-in」。
     */
    staleTime: 0,
    /**
     * `5 * 60_000`（= React Query 默认值）。只管**已无任何屏在读**的 query：常驻 tab 屏失焦时
     * observer 是 `enabled: false` 而非退订，仍挂在 cache 上不进 gc 倒计时（ADR-0149），所以
     * 「切回来还有没有上一份数」不由这个数决定，别为切 tab 闪骨架去抬它。
     */
    gcTime: 5 * 60_000,
    /**
     * `true`（= React Query 默认值）。这是「恢复联网后自动重取」的那根开关，也是本票接
     * `onlineManager` 之后唯一真正开始工作的重取信号。
     *
     * ⚠️ 与 `refetchOnWindowFocus` 是**两根轴**：后者的退订清单归各 context（SIGLA-654），
     * 壳不碰；reconnect 属网络轴，归壳。别因为某个读写了 `refetchOnWindowFocus: false`
     * 就顺手把它的 reconnect 也关掉。
     */
    refetchOnReconnect: true,
  },
  mutations: {
    /**
     * 🔴 `"always"`，**不是** `"online"`——这一条是接 `onlineManager` 的直接连带后果，必须一起落。
     *
     * React Query 对 mutation 的 `"online"` 语义是「离线时挂起，联网后**自动补发**」。本壳的
     * mutation 是下单 / 撤单 / 改杠杆 / 转账这类 HL `/exchange` 写动作——「用户在隧道里点了
     * 买入，五分钟后出隧道自动成交」是事故，不是体验。故写动作一律**立刻尝试、立刻失败**，
     * 由调用方把错误呈现给用户，重试的决定权留在用户手上。
     */
    networkMode: "always",
    /**
     * `0`（= React Query 默认值）。写动作**不自动重试**：HL `/exchange` 的 ack 一旦是
     * `{"status":"ok"}` 就已生效（SIGLA-498），而超时 / 断流这类错误分不清「没到」还是
     * 「到了但回包丢了」——自动重打的下场是重复下单。
     */
    retry: 0,
  },
};
