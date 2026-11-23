// 跨 context 历史表的**多来源判别**（SIGLA-517）。
//
// 一张历史表在跨 Perps / Spot / Outcomes 之后不再只有一条来源，于是 SIGLA-519 的
// `hasSnapshot` / `isError` 要先从多条来源合成。规则写成纯函数放这里，是因为它有两条
// 只能靠判断决定、错了就会骗人的地方：
//
//  🔒 1. **不是每条来源都能报错。** spot / outcome 的成交在非聚合模式下没有 query 在跑
//        （`enabled: aggregateByTime`），数据全靠 WS 往缓存里写。这种来源的 `isError`
//        恒为 false，`hasSnapshot` 在 socket 没连上时也恒为 false——把它算进合成结果，
//        「socket 断了」就会变成「这张表永远 Loading…，且没有 Retry」。故它只有在真的
//        有 query 在跑时（`isAuthoritative`）才参与判别。
//  🔒 2. **缺席的来源要整条排除，而不是当成「还没到」。** 不支持 outcome 的网络上那条
//        query 根本不发，永远拿不到快照；算进去等于让主网的历史表永远停在 loading。
//        这种来源直接不进 `sources` 数组。
export interface AccountHistorySource {
  /** 这条来源当前是否真的有 query 在跑；false 表示它既给不出快照也给不出错误。 */
  readonly isAuthoritative: boolean;
  /** 该来源已有成功快照（`query.data !== undefined`），不是「rows 非空」。 */
  readonly hasSnapshot: boolean;
  /** 该来源终态失败。 */
  readonly isError: boolean;
  readonly refetch: () => Promise<unknown>;
}

export interface AccountHistorySourcesRead {
  /** 全部**权威**来源都有快照。没有任何权威来源时为 false（那不叫「已就绪」）。 */
  readonly hasSnapshot: boolean;
  /** 任一权威来源终态失败。 */
  readonly isError: boolean;
}

export function combineAccountHistorySources(
  sources: ReadonlyArray<AccountHistorySource>,
): AccountHistorySourcesRead {
  const authoritative = sources.filter((source) => source.isAuthoritative);
  return {
    hasSnapshot: authoritative.length > 0 && authoritative.every((source) => source.hasSnapshot),
    isError: authoritative.some((source) => source.isError),
  };
}

/**
 * 只重取**真的失败了**的来源；一条都没失败时（例如联表输入还在路上）退回重取第一条权威来源，
 * 保证 Retry 永远做点什么。
 *
 * 🔒 为什么不整批重取：`CONTEXT.md` 的「历史表读状态」把「扇出到全部账户活动来源的 refetch」
 * 列为 _Avoid_——一次定向 Retry 变成三次请求，在 HL 的 1200/min IP 预算下是实打实的浪费。
 */
export function refetchFailingAccountHistorySources(
  sources: ReadonlyArray<AccountHistorySource>,
): Promise<unknown> {
  const authoritative = sources.filter((source) => source.isAuthoritative);
  const failing = authoritative.filter((source) => source.isError);
  const targets = failing.length > 0 ? failing : authoritative.slice(0, 1);
  return Promise.allSettled(targets.map((source) => source.refetch()));
}

/**
 * **用户显式手势**（下拉刷新，SIGLA-642）触发的整表重取：打该表**全部**权威来源，并单飞。
 *
 * 🔒 与 `refetchFailingAccountHistorySources`（定向 Retry）的分工，别混：
 *  - Retry 修的是「某条来源失败了」⇒ 只打失败的那条，一次 Retry 变三次请求是浪费
 *    （`CONTEXT.md` 把「扇出到全部账户活动来源的 refetch」列为 _Avoid_ 说的就是这个）。
 *  - 下拉刷新答的是「这张表的行现在是不是最新的」⇒ 行由三条来源**共同**投影，只刷 perps 那条
 *    会让 spot / outcome 的行留在旧值且屏上零提示。故整表刷是这条 Avoid 的**受限例外**：
 *    仅限当前展示的那张表、仅限它自己的权威来源（不跨表、不扇出到整个账户活动）。
 *
 * 🔒 单飞不在这里判：判据是「上一发**手势**有没有落地」（`usePullRefreshFlight`），
 *    不是「任一来源 query 在飞」——后者会把后台轮询也算成刷新中，把手势顶成静默 no-op。
 */
export function refetchAllAccountHistorySources(
  sources: ReadonlyArray<AccountHistorySource>,
): Promise<unknown> {
  const authoritative = sources.filter((source) => source.isAuthoritative);
  return Promise.allSettled(authoritative.map((source) => source.refetch()));
}
