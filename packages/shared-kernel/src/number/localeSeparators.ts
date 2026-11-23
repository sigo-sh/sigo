/** `locale` 的千分位与小数点符号——数字门面内部件，仅供 `relocalizeIntlNumber` 读 Intl 产物。 */
export function localeSeparators(locale: string): {
  readonly group: string;
  readonly decimal: string;
} {
  const format = new Intl.NumberFormat(locale);
  // iOS Hermes 的 Intl.NumberFormat 没有 formatToParts，退回解析 format 结果
  if (typeof format.formatToParts !== "function") {
    const matched = /^\d+(\D*)\d{3}(\D+)5$/.exec(format.format(10000.5));
    return {
      group: matched?.[1] || ",",
      decimal: matched?.[2] ?? ".",
    };
  }
  const parts = format.formatToParts(1000.1);
  return {
    group: parts.find((part) => part.type === "group")?.value ?? ",",
    decimal: parts.find((part) => part.type === "decimal")?.value ?? ".",
  };
}
