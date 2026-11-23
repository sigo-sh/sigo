// Telegram update / 审批预览这类外来 JSON 的读取工具（SIGLA-2466 review T1）：Channel 的解析器只认普通对象与正整数 id，免得每个文件各抄一份。
// 纯函数、零运行时依赖。

/** 普通 JSON 对象（非数组、非 null）→ 原样；其余 → null。 */
export function plainObjectOf(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Telegram 的数字 id（user / chat / message / update / topic）：正的安全整数。 */
export function isPositiveId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
