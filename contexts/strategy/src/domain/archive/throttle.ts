// HL 请求权重与采集节流（spec §6「限流」）。
//
// HL REST 限额（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits）：
// - 每个 IP 所有 REST 请求合计 1200 权重 / 分钟；
// - `meta`、`predictedFundings` 属「其余已文档化的 info 请求」= 20；`allMids` = 2（盘中检查币多时采样用，SIGLA-1878）；
// - `candleSnapshot` 20，另按返回条目每 60 根 +1；
// - `fundingHistory` 20，另按返回条目每 20 条 +1。
// 采集只用总额度的一部分（Bot 等其他 Worker 也从 Cloudflare 出口请求 HL，合并判定见 ADR-0231 §3，落地是 SIGLA-1886），按滑动 60 秒窗口记账：
// 请求前按预估权重判断放不放行，请求后按实际条目数记账。

export const HL_IP_WEIGHT_PER_MINUTE = 1200;

/** 采集每分钟最多用的 HL 权重：IP 总额度的一半，另一半留给同出口的 Bot。 */
export const COLLECTOR_WEIGHT_PER_MINUTE = HL_IP_WEIGHT_PER_MINUTE / 2;

export const WEIGHT_WINDOW_MS = 60_000;

/** 停止前两笔历史读取各 20，仓位偏差结算另读仓位 2。翻页与条目附加权重另计。 */
export const LIVE_STOP_WEIGHT_RESERVE = 42;

/**
 * HL 单次响应的条目上限：`candleSnapshot` 只给最近 5000 根；按时间区间的列表类每页 500 条
 *（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#pagination）。
 */
export const CANDLE_SNAPSHOT_LIMIT = 5000;
export const TIME_RANGE_PAGE_LIMIT = 500;

export type HlInfoRequestKind =
  "meta" | "allMids" | "candleSnapshot" | "fundingHistory" | "predictedFundings";

/** 条目整除（「每 N 条 +1」按满 N 条计）。计数是整数次数，不是金融值。 */
function per(items: number, every: number): number {
  return (items - (items % every)) / every;
}

/** 一次 info 请求的权重（返回 `items` 条）。 */
export function hlInfoWeight(kind: HlInfoRequestKind, items: number): number {
  switch (kind) {
    case "meta":
    case "predictedFundings":
      return 20;
    case "allMids":
      return 2;
    case "candleSnapshot":
      return 20 + per(items, 60);
    case "fundingHistory":
      return 20 + per(items, 20);
  }
}

const INFO_REQUEST_KINDS: readonly HlInfoRequestKind[] = [
  "meta",
  "allMids",
  "candleSnapshot",
  "fundingHistory",
  "predictedFundings",
];

/** 「其余已文档化的 info 请求」的权重（见文件头的权重表）。 */
const OTHER_INFO_WEIGHT = 20;

/**
 * 按 info `type` 算一次请求的权重（HL 请求计量用，SIGLA-1886）：采集发上面几种，别的按「其余已文档化的 info 请求」20 计，
 * 防以后加了请求没跟上。
 */
export function infoRequestWeight(type: string, items: number): number {
  // 权重 2 的：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits
  //（`orderStatus` 是实盘下单结果不明时按 cloid 查的，SIGLA-2049）
  if (type === "clearinghouseState" || type === "spotClearinghouseState" || type === "orderStatus")
    return 2;
  // 实盘对账（SIGLA-2045）：成交与资金费每返回 20 条再加 1
  if (type === "userFills" || type === "userFillsByTime" || type === "userFunding")
    return OTHER_INFO_WEIGHT + per(items, 20);
  const kind = INFO_REQUEST_KINDS.find((candidate) => candidate === type);
  return kind === undefined ? OTHER_INFO_WEIGHT : hlInfoWeight(kind, items);
}

/** 15m 采集、盘中检查、账户预检、预测资金费率共用一本权重账。 */
export type WeightSource =
  | "collection"
  | "intrabar"
  | "account"
  | "predictedFundings"
  | "minuteArchive"
  /** staging 给 1m / 5m 部署按需拉近期 1m（SIG-206）。 */
  | "minuteFeed";

/** 一笔已花出去的权重。 */
export interface WeightSpend {
  readonly at: number;
  readonly weight: number;
  readonly source: WeightSource;
}

/**
 * 每分钟的 HL 权重怎么分（SIGLA-1878，2026-11-02 大佬定）：
 * - production（采集 DO 角色 `collector`）合计用采集预算（IP 额度的一半，另一半留给同出口的 Bot）。盘中检查按 `intrabar`
 *   那一份选模式（放得进就按 1m 拉，放不进改 allMids），请求时只受合计限制（优先）；有在盯的部署时 15m 采集只用剩下的那份
 *  （一轮约 240 / 分钟够用），没有就用满。
 * - staging（`reader`）不采集，只为本环境部署做盘中检查，取小的。
 * - 行情流稳定时（SIGLA-2268）15m 采集只留 {@link STREAMING_COLLECTION_WEIGHT_PER_MINUTE}。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits
 */
export interface WeightShares {
  /** 普通读取合计，已经扣除停止预留。 */
  readonly total: number;
  readonly collection: number;
  readonly intrabar: number;
}

export const INTRABAR_WEIGHT_PER_MINUTE = { collector: 300, reader: 100 } as const;

/**
 * 行情流稳定时 15m 采集的份额（SIGLA-2268）：15m 从流里取、不再打 REST，剩下整点资金费（一轮约 180 币 × 21 ≈ 3,800，25 分钟内
 * 摊完）、每日对账、刷新币表与偶发回退。普通预算里让出来的部分也能用于实盘账户读取。
 */
export const STREAMING_COLLECTION_WEIGHT_PER_MINUTE = 150;

export function weightShares(
  role: "collector" | "reader",
  watching: boolean,
  /** 行情流稳定（`streamSteady`）：15m 不再走 REST。 */
  streaming = false,
): WeightShares {
  if (role === "reader") {
    const total = INTRABAR_WEIGHT_PER_MINUTE.reader - LIVE_STOP_WEIGHT_RESERVE;
    return {
      total,
      collection: 0,
      intrabar: total,
    };
  }
  const intrabar = INTRABAR_WEIGHT_PER_MINUTE.collector;
  const total = COLLECTOR_WEIGHT_PER_MINUTE - LIVE_STOP_WEIGHT_RESERVE;
  const collection = streaming
    ? STREAMING_COLLECTION_WEIGHT_PER_MINUTE
    : watching
      ? total - intrabar
      : total;
  return { total, collection, intrabar };
}

export type BudgetDecision =
  | { readonly ok: true }
  /** 预算不够：最早在 `retryAt` 时窗口里腾得出 `estimate`。 */
  | { readonly ok: false; readonly retryAt: number };

/**
 * 滑动窗口：过去 60 秒已花的权重 + 这次预估 ≤ 预算才放行。不够时给出最早能放行的时刻（最旧的几笔滑出窗口之后）。
 * 单次预估本身超预算（理论上不会，单次请求最多一百出头）按「窗口清空即放行」处理，免得永远卡住。
 */
export function checkBudget(
  spent: readonly WeightSpend[],
  now: number,
  estimate: number,
  budget: number = COLLECTOR_WEIGHT_PER_MINUTE,
): BudgetDecision {
  const live = spent
    .filter((entry) => entry.at > now - WEIGHT_WINDOW_MS)
    .sort((a, b) => a.at - b.at);
  let used = live.reduce((sum, entry) => sum + entry.weight, 0);
  if (used + estimate <= budget || live.length === 0) return { ok: true };
  for (const entry of live) {
    used -= entry.weight;
    if (used + estimate <= budget || used === 0) {
      return { ok: false, retryAt: entry.at + WEIGHT_WINDOW_MS };
    }
  }
  return { ok: false, retryAt: now + WEIGHT_WINDOW_MS };
}

/**
 * 某一类请求放不放行：这一类过去 60 秒花的不超过自己那一份，所有来源合计也不超过总额。两道都过才放行；不过就取两者里更晚
 * 能放行的时刻。
 */
export function checkShare(
  spent: readonly WeightSpend[],
  now: number,
  estimate: number,
  limits: { readonly source: WeightSource; readonly share: number; readonly total: number },
): BudgetDecision {
  const own = checkBudget(
    spent.filter((entry) => entry.source === limits.source),
    now,
    estimate,
    limits.share,
  );
  const all = checkBudget(spent, now, estimate, limits.total);
  if (own.ok && all.ok) return { ok: true };
  return {
    ok: false,
    retryAt: Math.max(own.ok ? now : own.retryAt, all.ok ? now : all.retryAt),
  };
}

/** 后台采集只花余量，先给盘中检查和即将到期的 15m 采集留各自的份额。 */
export function remainingBackgroundWeight(
  spent: readonly WeightSpend[],
  shares: WeightShares,
  collectionDue: boolean,
): number {
  let collection = 0;
  let intrabar = 0;
  let other = 0;
  for (const entry of spent) {
    if (entry.source === "collection") collection += entry.weight;
    else if (entry.source === "intrabar") intrabar += entry.weight;
    else other += entry.weight;
  }
  const protectedWeight =
    Math.max(collection, collectionDue ? shares.collection : 0) +
    Math.max(intrabar, shares.intrabar);
  return shares.total - protectedWeight - other;
}
