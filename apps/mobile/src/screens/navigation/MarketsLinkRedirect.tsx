// 旧 Markets tab 的地址（`/markets`，深链 `sigla://markets`）改落搜索 tab（SIGLA-2081；ADR-0248 起 `/search` 是 tab）：底栏已无 Markets，
// 「逛行情」并进了搜索的空态（自选 / 最近 / 涨跌榜 / Browse all）。replace 而非 push：返回不该回到这个空壳。
import { Redirect } from "expo-router";

export function MarketsLinkRedirect() {
  return <Redirect href="/search" />;
}
