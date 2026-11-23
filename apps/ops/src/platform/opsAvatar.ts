/** 运营台头像派生（review B9 合并为一份）：首字母与稳定底色。 */

/** 头像首字母：只取字母数字分词（`BTC (sekaw)` → BS，`@pump_king` → PK，`Ann Lee` → AL）。 */
export function initialsOf(label: string): string {
  const words = label.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== "");
  const letters =
    words.length >= 2
      ? `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`
      : (words[0] ?? "").slice(0, 2);
  return letters.toUpperCase() || "?";
}

const AVATAR_CLASSES = ["bg-chart-1", "bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-chart-5"];

/** 头像底色：按字符串稳定挑一个图表色（类名写全，Tailwind 才扫得到）。 */
export function avatarClassOf(seed: string): string {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_CLASSES[hash % AVATAR_CLASSES.length] ?? "bg-chart-3";
}
