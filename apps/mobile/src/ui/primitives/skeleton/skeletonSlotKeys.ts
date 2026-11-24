/**
 * 骨架槽位名。槽的身份是**位置**不是数据，故 key 取自一张常量表而不是渲染期下标
 * （同 `OrderBookPanel` 的 `PLACEHOLDER_SLOT_KEYS` 口径）。各面各建一次的 `Array.from`
 * 收在这里，免得同一句话抄五遍。
 */
export function skeletonSlotKeys(prefix: string, count: number): readonly string[] {
  return Array.from({ length: count }, (_unused, slot) => `${prefix}-slot-${slot}`);
}
