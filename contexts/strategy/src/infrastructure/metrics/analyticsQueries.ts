// Analytics Engine SQL 查询串（SIG-172）：strategy 自己 dataset 的数据访问，壳（apps/strategy）只读 binding、发请求、解析行。
// 方言：Analytics SQL API，COUNT 自动按采样权重还原。字段见 apps/strategy `metrics.ts`：blob1 = 事件名，evaluation 的 blob2 = outcome。

/** dataset 名拼进 SQL 标识符：只放行 AE 合法名，防注入（值来自部署 vars，不来自请求）。 */
const DATASET_NAME = /^[A-Za-z0-9_]+$/;

/** 三条 SQL。求值分两段查：过去 1 h，与它之前 24 h 的基线（判「突然升高」）。 */
export function alertQueries(dataset: string) {
  if (!DATASET_NAME.test(dataset)) throw new Error("invalid metrics dataset name");
  const from = `events.analyticsEngine.${dataset}`;
  const evaluationsBetween = (window: string) => `SELECT blob2 AS outcome, COUNT(*) AS n
FROM ${from}
WHERE ${window} AND blob1 = 'evaluation'
GROUP BY outcome`;
  return {
    evaluations: evaluationsBetween("timestamp >= NOW() - INTERVAL '1' HOUR"),
    evaluationBaseline: evaluationsBetween(
      "timestamp >= NOW() - INTERVAL '25' HOUR AND timestamp < NOW() - INTERVAL '1' HOUR",
    ),
    sandboxWorkers: `SELECT COUNT(*) AS n
FROM ${from}
WHERE timestamp >= TODAY() AND blob1 = 'sandbox_worker'`,
  };
}
