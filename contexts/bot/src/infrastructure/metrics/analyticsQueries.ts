// Analytics Engine SQL 查询串（SIG-172）：bot 自己 dataset 的数据访问，壳（apps/bot）只读 binding、发请求、解析行。
// 方言：Analytics SQL API，SUM / COUNT 自动按采样权重还原，不手乘 `_sample_interval`。字段见 apps/bot `metrics.ts`。

/** dataset 名拼进 SQL 标识符：只放行 AE 合法名，防注入（值来自部署 vars，不来自请求）。 */
const DATASET_NAME = /^[A-Za-z0-9_]+$/;

function table(dataset: string): string {
  if (!DATASET_NAME.test(dataset)) throw new Error("invalid metrics dataset name");
  return `events.analyticsEngine.${dataset}`;
}

/** 当日（UTC）该类总花费（micro-USD）。`spendEvent` 是 AE 事件名（blob1）：`hosted_spend` / `computer_spend`。 */
export function dailyBudgetSpendQuery(
  dataset: string,
  spendEvent: "hosted_spend" | "computer_spend",
): string {
  return `SELECT SUM(double1) AS spent_micro_usd
FROM ${table(dataset)}
WHERE timestamp >= TODAY() AND blob1 = '${spendEvent}'`;
}

/** 最近 15 分钟的桌面节点事故计数，按信号码（blob3）。 */
export function desktopIncidentQuery(dataset: string): string {
  return `SELECT blob3 AS code, SUM(double1) AS count
FROM ${table(dataset)}
WHERE timestamp >= NOW() - INTERVAL '15' MINUTE AND blob1 = 'desktop_telemetry' AND blob2 = 'incident'
GROUP BY code`;
}

/** HL 红线两条 SQL：hl_request 的 blob3 = colo、double1 = 权重、double3 = 是否 429。 */
export function redlineQueries(dataset: string) {
  const from = table(dataset);
  return {
    weightPerMinute: `SELECT blob3 AS colo, toStartOfInterval(timestamp, INTERVAL '1' MINUTE) AS minute, SUM(double1) AS weight
FROM ${from}
WHERE timestamp >= NOW() - INTERVAL '1' HOUR AND blob1 = 'hl_request'
GROUP BY colo, minute`,
    rateLimitedToday: `SELECT blob3 AS colo, COUNT(*) AS requests, SUM(double3) AS rate_limited
FROM ${from}
WHERE timestamp >= TODAY() AND blob1 = 'hl_request'
GROUP BY colo`,
  };
}
