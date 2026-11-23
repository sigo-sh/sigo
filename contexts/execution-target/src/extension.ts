// `@sigla/execution-target/extension` 门（SIGLA-2250）：Chrome 扩展打包的那一小撮纯函数——H1 资金类名单判定与 KV 名单解码。
// 扩展是 MV3 service worker（无 React、无 zustand、无 Node），所以这扇门只放零依赖的纯函数；同一份代码执行器也经
// `@sigla/execution-target/server` 判一次（规格 §5.1「判定在执行器与扩展两处各做一次」）。

export {
  DESKTOP_BROWSER_INTERNAL_SCHEMES,
  DESKTOP_FINANCE_BASELINE,
  financeSiteMatch,
  financeSitesOf,
  isBrowserInternalUrl,
  normalizeSiteHost,
} from "./domain/tools/desktop/desktopFinanceSites";
export type {
  DesktopFinanceBlock,
  DesktopFinanceSite,
} from "./domain/tools/desktop/desktopFinanceSites";
