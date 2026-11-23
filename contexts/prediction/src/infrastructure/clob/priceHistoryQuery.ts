/**
 * priceHistoryQuery — 概率历史「取哪一段、采多细」的查询参（findings/01 §3.2）。
 *
 * `interval` 枚举取自官方 spec（`max|all|1m|1w|1d|6h|1h`；⚠️ **`1m` = 1 month 非 1 minute**，官方未标注含义）；
 * `fidelity` 单位 = **分钟**（官方原文 "Accuracy of the data expressed in minutes"）。
 * 判官 = <https://docs.polymarket.com/api-reference/markets/get-prices-history.md>
 */
export type PriceHistoryInterval = "1h" | "6h" | "1d" | "1w" | "1m" | "max";

/** 各 interval 的默认 fidelity（分钟）——粗调点数落在 ~60..250 之间，图流畅又不失真。 */
export const DEFAULT_FIDELITY_MINUTES: Record<PriceHistoryInterval, number> = {
  "1h": 1,
  "6h": 5,
  "1d": 15,
  "1w": 60,
  "1m": 180,
  max: 720,
};

/**
 * 取值范围的两种说法（官方 spec 明示**互斥**）：
 * - `interval` —— 以**当下**为终点的一段时长（看正在跑的盘）。
 * - `startTs`/`endTs`（unix 秒）—— 一段确切区间（回看一个已经收了的窗）。
 *
 * 🔴 已结算窗只能用后者：2026-07-29 实测 `interval=1h` 对一个两天前收的窗返 `{"history":[]}`——
 * 那段历史压根不在「最近 1 小时」里，而 interval 的终点恒是当下。
 */
export type PriceHistoryRange =
  | { readonly interval: PriceHistoryInterval }
  | { readonly startTs: number; readonly endTs: number };

/**
 * 区间档的默认 fidelity（分钟）：**按跨度查表**，与 `DEFAULT_FIDELITY_MINUTES` 同款一张表定死。
 *
 * 写成表不写成「跨度 ÷ 目标点数」是刻意的：除法要配取整，而 updown 的五档跨度本来就是离散的，
 * 一张表既准又不必解释取整策略。档位只是**采样请求**，不是承诺点数——5 分钟窗按 1 分钟采
 * 实测最多也就 5 个点（2026-07-29），那不是档没选好，是那段历史只有这么多。
 */
const RANGE_FIDELITY_LADDER: readonly (readonly [
  maxSpanSeconds: number,
  fidelityMinutes: number,
])[] = [
  [30 * 60, 1], // ≤30 分钟窗（5M / 15M）
  [6 * 3600, 5], // ≤6 小时（1H / 4h）
  [26 * 3600, 15], // ≤1 天（daily；留 2h 余量吃夏令时/上下架偏移）
];

/** 比 daily 还长的区间（本页不产生）——查表落空时的兜底，宁可粗也别塌成空图。 */
const LONG_RANGE_FIDELITY_MINUTES = 60;

/**
 * 取值范围 → 单条 `GET /prices-history` 的查询参。
 *
 * ⚠️ **只服务单条版**：批量版的区间参是 snake_case（`start_ts`/`end_ts`，见 `fetchBatchPriceHistory`
 * 的告警），两版真正共用的只有上面那张 `DEFAULT_FIDELITY_MINUTES`。
 *
 * 两档**绝不同时出现**：同时传 `interval` 与 `startTs/endTs` 时上游按 interval 解释，
 * 区间被静默忽略 ⇒ 回看历史窗会拿到一张空图而没有任何报错。
 */
export function priceHistorySearchParams(
  range: PriceHistoryRange,
  fidelity?: number,
): Record<string, string | number> {
  if ("interval" in range) {
    return {
      interval: range.interval,
      fidelity: fidelity ?? DEFAULT_FIDELITY_MINUTES[range.interval],
    };
  }
  const spanSeconds = range.endTs - range.startTs;
  const ladderStep = RANGE_FIDELITY_LADDER.find(([maxSpan]) => spanSeconds <= maxSpan);
  return {
    startTs: range.startTs,
    endTs: range.endTs,
    fidelity: fidelity ?? ladderStep?.[1] ?? LONG_RANGE_FIDELITY_MINUTES,
  };
}

/**
 * 一个 updown 窗口该怎么取它的概率历史——**窗口已经过去就按区间取，否则看最近 1 小时**。
 *
 * 🔴 判据是「窗口终点已过」而**不是**「代理说 settled」：官方卡着没 resolve 的旧窗、代理挂掉
 * （phase 未知）的旧窗，历史同样早就不在「最近 1 小时」里，用 `interval` 一律返 `{"history":[]}`。
 * 按 phase 分派会让这两类窗静默显示「无概率历史」——而它们的曲线明明取得到（PRD US 6/8/32）。
 *
 * ⚠️ 这**不是**拿客户端时钟定生命周期（PRD D4 禁的是那个）：生命周期仍由服务端 phase 决定，
 * 这里只回答一个纯取数问题「取历史窗还是取实时尾巴」，误判的后果最多是多取/少取一段曲线。
 * 故 `windowEnded` 由调用方（壳）用它既有的倒计时给出——render 期不读时钟。
 *
 * 窗口两端缺任一（`endDate` 非法 / cadence 不认）→ 回退实时尾巴：没有区间可取。
 */
export function priceHistoryRangeForWindow(window: {
  readonly windowStartMs: number | null;
  readonly windowEndMs: number | null;
  readonly windowEnded: boolean;
}): PriceHistoryRange {
  const { windowStartMs, windowEndMs, windowEnded } = window;
  if (!windowEnded || windowStartMs === null || windowEndMs === null) return { interval: "1h" };
  return { startTs: toUnixSeconds(windowStartMs), endTs: toUnixSeconds(windowEndMs) };
}

/** ms → unix 秒（上游区间参的单位）。非金融量：截掉毫秒余数即可，差 1 秒不影响任何读数。 */
function toUnixSeconds(ms: number): number {
  return (ms - (ms % 1000)) / 1000;
}
