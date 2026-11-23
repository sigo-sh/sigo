// 指标状态要能落盘（模拟部署每根推进一步，两根之间存进快照，SIGLA-1877）：每个实例都给出纯数据的快照、能从快照还原。
// 有限 double 经 JSON 往返是精确的；JSON 表示不了的 NaN / ±Infinity 和会丢符号的 -0 记成字符串，还原后逐位相同。

/** 指标实例落盘用的数值：有限值原样，NaN / ±Infinity / -0 记成字符串。 */
export type StoredNumber = number | "NaN" | "Infinity" | "-Infinity" | "-0";

export function storeNumber(value: number): StoredNumber {
  if (Object.is(value, -0)) return "-0";
  if (Number.isNaN(value)) return "NaN";
  if (value === Number.POSITIVE_INFINITY) return "Infinity";
  if (value === Number.NEGATIVE_INFINITY) return "-Infinity";
  return value;
}

export function loadNumber(value: StoredNumber): number {
  return typeof value === "number" ? value : Number.parseFloat(value);
}
