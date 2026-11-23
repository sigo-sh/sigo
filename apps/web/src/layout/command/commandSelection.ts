/** 列表真实渲染顺序里的第一个可选中值：`null` / 空串跳过。 */
export function firstCommandValue(
  candidates: ReadonlyArray<string | null | undefined>,
): string | null {
  return (
    candidates.find((value): value is string => typeof value === "string" && value !== "") ?? null
  );
}
