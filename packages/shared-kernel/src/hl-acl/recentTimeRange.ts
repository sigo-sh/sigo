/**
 * HL 时间范围类 info（`userFunding` / `userNonFundingLedgerUpdates` …）的「读最近的记录」。
 *
 * 这类端点按 startTime **升序**返回、单次至多一页（资金费 500 条、账本 2000 条，
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#pagination ），超出的被从
 * **新端**截掉——繁忙地址直接查整个回看窗口，拿到的是窗口里最旧的那一页，而不是最近的。
 *
 * 做法：先查整个窗口，不满一页即全量（一次请求了事）。满页则从现在起反向按 span、2·span、4·span… 的不重叠
 * 窗口回看（窗口内满页再正向翻页），凑齐 `target` 条即停。
 */

/** 一页读结果。`lastTime` = 本页末条（最晚一条）的时间，翻页游标用。 */
export interface TimeRangePage<T> {
  readonly rows: readonly T[];
  readonly isFull: boolean;
  readonly lastTime: number | null;
}

export interface RecentTimeRangeRead<T> {
  readonly rows: readonly T[];
  /** 从这一刻起的记录是完整的（反向回看最后一个窗口的起点）；`null` = 读到的就是整个回看窗口。 */
  readonly coversFrom: number | null;
}

/**
 * 读满 [start, end] 闭区间：满页即从**末条时间本身**继续正向翻页——同一时刻可有多条记录（资金费整点所有币种
 * 共用一个结算时间），从 +1 续会漏掉被页尾切开的那批；重读的重叠行由调用方按记录身份去重。整页都是同一
 * 时刻时才 +1（否则原地打转）。
 */
export async function readTimeRange<T>(
  readPage: (startTime: number, endTime: number) => Promise<TimeRangePage<T>>,
  start: number,
  end: number,
): Promise<readonly T[]> {
  const rows: T[] = [];
  let cursor = start;
  for (;;) {
    const page = await readPage(cursor, end);
    rows.push(...page.rows);
    if (!page.isFull || page.lastTime === null) return rows;
    cursor = page.lastTime > cursor ? page.lastTime : cursor + 1;
  }
}

export async function readRecentTimeRange<T>(options: {
  readonly readPage: (startTime: number, endTime: number) => Promise<TimeRangePage<T>>;
  /** 回看窗口下沿（含）。 */
  readonly floor: number;
  readonly now: number;
  /** 反向回看的首个窗口宽度（ms），之后逐次翻倍。 */
  readonly initialSpanMs: number;
  /** 凑齐这么多条即停止往更早回看。 */
  readonly target: number;
}): Promise<RecentTimeRangeRead<T>> {
  const { readPage, floor, now, initialSpanMs, target } = options;
  const whole = await readPage(floor, now);
  if (!whole.isFull) return { rows: whole.rows, coversFrom: null };
  const rows: T[] = [];
  let end = now;
  let span = initialSpanMs;
  let coversFrom = now;
  while (rows.length < target && end >= floor) {
    const start = Math.max(floor, end - span + 1);
    rows.push(...(await readTimeRange(readPage, start, end)));
    coversFrom = start;
    end = start - 1;
    span *= 2;
  }
  return { rows, coversFrom };
}
