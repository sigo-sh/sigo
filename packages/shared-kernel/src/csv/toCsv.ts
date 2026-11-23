/**
 * 历史表 CSV 序列化原语（earn / staking / account history 共用，两壳通用）。
 * 纯字符串序列化——调用方传未格式化的原始值，导出物给的是数据不是展示串；
 * 落地（浏览器下载 / 原生分享）归各壳。
 */

/** RFC 4180：含分隔符 / 引号 / 换行的字段要加引号并转义内部引号。 */
function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toCsv(header: readonly string[], rows: ReadonlyArray<readonly string[]>): string {
  return [header, ...rows].map((row) => row.map(csvField).join(",")).join("\n");
}
