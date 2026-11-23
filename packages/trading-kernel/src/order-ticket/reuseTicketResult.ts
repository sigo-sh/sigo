import BigNumber from "bignumber.js";

/** 成品读投影按值保留引用；不把 DTO/实体原型或方法复制成普通对象。 */
export function reuseTicketResult<T>(previous: T | undefined, next: T): T {
  if (Object.is(previous, next)) return next;
  if (BigNumber.isBigNumber(previous) && BigNumber.isBigNumber(next)) {
    return previous.eq(next) ? previous : next;
  }
  if (previous instanceof Set && next instanceof Set) {
    return previous.size === next.size && [...next].every((value) => previous.has(value))
      ? previous
      : next;
  }
  if (previous instanceof Map && next instanceof Map) {
    // 字段反馈每次裁决都是新 Map：按条目复用，让未变的逐侧裁决保持引用。
    const before = previous as Map<unknown, unknown>;
    const entries = [...(next as Map<unknown, unknown>)].map(
      ([key, value]) => [key, reuseTicketResult(before.get(key), value)] as const,
    );
    return (
      before.size === entries.length &&
      entries.every(([key, value]) => before.has(key) && Object.is(before.get(key), value))
        ? previous
        : new Map(entries)
    ) as T;
  }
  if (!previous || !next || typeof previous !== "object" || typeof next !== "object") return next;
  if (Array.isArray(previous) && Array.isArray(next)) {
    // Array.isArray 对泛型 T 只收窄到 any[]，先落成 unknown[] 再递归，避免 any 外溢。
    const beforeItems = previous as unknown[];
    const afterItems = next as unknown[];
    const values = afterItems.map((value, index) => reuseTicketResult(beforeItems[index], value));
    return (
      beforeItems.length === values.length && values.every((value, i) => value === beforeItems[i])
        ? previous
        : values
    ) as T;
  }
  if (
    Object.getPrototypeOf(previous) !== Object.prototype ||
    Object.getPrototypeOf(next) !== Object.prototype
  )
    return next;
  const before = previous as Record<string, unknown>;
  const after = next as Record<string, unknown>;
  const keys = Object.keys(after);
  const entries = keys.map((key) => [key, reuseTicketResult(before[key], after[key])] as const);
  return (
    keys.length === Object.keys(before).length &&
    entries.every(([key, value]) => Object.hasOwn(before, key) && Object.is(before[key], value))
      ? previous
      : Object.fromEntries(entries)
  ) as T;
}
