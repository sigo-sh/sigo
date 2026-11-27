/** 源码里是否有名为 `name` 的具名导出（`export function/const/class` 或 `export { name }`）。 */
export function hasExport(source: string, name: string): boolean {
  return [
    new RegExp(
      String.raw`^export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|class)\s+${name}\b`,
      "m",
    ),
    new RegExp(String.raw`^export\s*\{[^}]*\b${name}\b[^}]*\}`, "m"),
  ].some((pattern) => pattern.test(source));
}
