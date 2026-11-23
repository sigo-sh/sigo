// 线上形状解码的守卫（SIGLA-1656）：零依赖纯函数，各 context 与 Worker 壳共用（SIG-136 Q2 下沉）。封闭集合的取值清单
// 一律从持有方 context 引，不在壳里各抄一份。
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** `value` 是封闭集合 `values` 的成员（收窄成该字面量联合，免 `as`）。 */
export function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

export function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}
