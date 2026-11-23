/**
 * 图表符号 ticker 编解码 —— `<namespace>:<symbol>`。
 *
 * 一个常驻 widget / datafeed 要服务多个来源的符号（壳侧的 perp / spot / outcome），
 * 裸 coin 存在跨来源撞名风险（如 perp `HYPE` vs spot `@107` 的展示名同为 HYPE）。
 * namespace 前缀是唯一性的最小代价。
 *
 * ⚠️ widgets 包不认识具体 namespace 语义（ADR-0014：widgets 不放领域）——
 * namespace 由壳给定，这里只做纯字符串编解码。
 */
export interface ChartTickerParts {
  /** 符号来源命名空间（壳定义，widgets 不解释）。 */
  readonly namespace: string;
  /** 命名空间内的符号标识（HL coin / hlCoin 等，原样透传给壳注入的 feed）。 */
  readonly symbol: string;
}

const SEPARATOR = ":";

export function encodeChartTicker(namespace: string, symbol: string): string {
  return `${namespace}${SEPARATOR}${symbol}`;
}

/** 解析 ticker；缺分隔符 / 任一段为空一律返回 null（调用方按未知符号处理）。 */
export function decodeChartTicker(ticker: string): ChartTickerParts | null {
  const index = ticker.indexOf(SEPARATOR);
  if (index <= 0) return null;
  // symbol 段按首个分隔符切分，余下部分原样保留（symbol 本身允许含 ":"）。
  const symbol = ticker.slice(index + 1);
  if (symbol === "") return null;
  return { namespace: ticker.slice(0, index), symbol };
}
