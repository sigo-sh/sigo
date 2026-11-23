// 统一搜索的查询意图（ADR-0251 决策 3）：同一个输入框既搜市场也搜人，先判「用户想找什么」，
// 再由结果分组投影决定列表形状。纯函数，web ⌘K 与 mobile 搜索 tab 共用。
//
// 四种意图：
//   empty    —— 空输入：搜索 tab 的空态（自选 / 最近 / 涨跌榜）；
//   users    —— `@` 开头：只搜人，`query` 已去掉 `@` 与首尾空白；
//   address  —— 完整 0x 地址（大小写不敏感）：给一张直达卡；
//   text     —— 其余输入：市场在前、Traders 在后；地址片段按普通文本处理，不当地址。
//
// 地址判定只看「整段输入是不是 0x + 40 位十六进制」：39 / 41 位、带内部空格、前后缀都被拒；
// 首尾空白先 trim，所以粘贴时带出的空格不影响判定。

export type SearchIntent =
  | { readonly kind: "empty" }
  | { readonly kind: "users"; readonly query: string }
  | { readonly kind: "address"; readonly address: string }
  | { readonly kind: "text"; readonly query: string };

const FULL_ADDRESS = /^0[xX][0-9a-fA-F]{40}$/;

/** 整段输入是否是完整 0x 地址（大小写不敏感）；地址片段不算。 */
export function isFullAddress(value: string): boolean {
  return FULL_ADDRESS.test(value);
}

/** 交易员搜索的最小查询长度；server 与两壳共用，避免各写一份「至少 2 个字符」。 */
export const TRADER_SEARCH_MIN_QUERY_LENGTH = 2;

export function parseSearchIntent(input: string): SearchIntent {
  const text = input.trim();
  if (text === "") return { kind: "empty" };
  if (text.startsWith("@")) return { kind: "users", query: text.slice(1).trim() };
  if (isFullAddress(text)) return { kind: "address", address: text.toLowerCase() };
  return { kind: "text", query: text };
}

/** 不该出现交易员的入口（Trade 选币 sheet）只按普通市场文本处理，不解释 `@` / 地址。 */
export function marketOnlyIntent(input: string): SearchIntent {
  const text = input.trim();
  return text === "" ? { kind: "empty" } : { kind: "text", query: text };
}

/** 送到 server 交易员搜索的查询串；`null` = 不发请求（空输入 / `@` 后为空）。 */
export function traderSearchQueryOf(intent: SearchIntent): string | null {
  switch (intent.kind) {
    case "empty":
      return null;
    case "address":
      return intent.address;
    case "users":
    case "text":
      return intent.query.trim() === "" ? null : intent.query.trim();
  }
}
