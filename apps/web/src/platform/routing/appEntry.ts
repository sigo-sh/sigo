/**
 * app 的 **canonical 入口目标**（web 壳唯一真相源）。
 *
 * 「进 app」在全站有 7 个调用点（顶栏 / 汉堡导航 / 三条兜底 redirect / landing 的四个入口），
 * 它们此前各自手拼 `{ to: "/$locale/trade/$", params: { locale, _splat: DEFAULT_TRADE_COIN } }`。
 * 收成一个函数是因为 SIGLA-358 给它加了一条**不变量**：目标必须是**最终路径**，不许是
 * `/{locale}` 这种还要再经一次重定向才落地的中转站——七份手拼里只要有一份漏掉，那条入口的
 * locale 就会在重定向里被换成默认值，而页面照样打得开、没有任何红灯。
 *
 * SIGLA-1089 起，客户端入口（顶栏 logo / Trade、抽屉 Trade、`$` 与 `/trade` 兜底）改走
 * `lastTradeMarket.ts` 回上次访问的市场；本文件的 `defaultTradeLink` 只剩 server-safe / prerender
 * 路径（`$locale` 无效 locale 兜底 redirect），也是前者无记录时的回落。landing CTA 与 locale 根 redirect 改走 `appHomeLink`（登录后首页 = Bot）。
 *
 * 落 `platform/` 不落 `pages/trade/`：landing 与 trade 是两个**页面区块**，区块之间禁互引
 * （ADR-0053 / `package-by-feature`），跨页共享件只能住 `platform/` 或 `@sigla/*`。
 */

/**
 * URL 层默认 coin。canonical 真值是 perps 的 `DEFAULT_PERP_COIN`（活跃市场领域不变量，
 * ADR-0018）——本字面量必须与之保持一致。**刻意不从 @sigla/perps import**：本文件被 server-safe
 * 的路由重定向与 prerender 的 landing 双双消费，import perps barrel 会把整个 perps UI 图
 * （含 zustand / HL SDK / WS transport）拖进服务端模块图。
 */
export const DEFAULT_TRADE_COIN = "ETH";

/**
 * 「进 app」的最终落点：`/{locale}/trade/{DEFAULT_TRADE_COIN}`。
 *
 * 🔴 **收 `locale` 而不是钉 `DEFAULT_LOCALE`**：调用方各自持有自己那条路径的 locale 真相源
 * （app 内是路由参数，landing 是 URL 派生的产物 locale），中转到 `/{locale}` 根再让重定向
 * 补 locale 会把非默认语言的访客静默甩回英文（SIGLA-358 的缺陷现场）。
 */
export function defaultTradeLink(locale: string) {
  return tradeLink(locale, DEFAULT_TRADE_COIN);
}

/**
 * 指定 coin 的交易页落点 `/{locale}/trade/{coin}`；coin 逐字镜像 HL（spot `HYPE/USDC`，ADR-0024）。
 * 跨页跳交易页（如 Earn 资产名）走这里，不各自手拼路由对象。
 */
export function tradeLink(locale: string, coin: string) {
  return {
    to: "/$locale/trade/$",
    params: { locale, _splat: coin },
  } as const;
}

/**
 * 登录后首页 = Bot（ADR-0199 §2 / ADR-0214 §3）：landing CTA 与 `$locale` 兜底 redirect 的最终落点 `/{locale}/bot`。
 * 同样遵守「最终路径、不经 `/{locale}` 中转」不变量。
 */
export function appHomeLink(locale: string) {
  return { to: "/$locale/bot", params: { locale } } as const;
}
