// 「HL 网络 → App 深链 scheme」的唯一定义（ADR-0303 §3）：桌面、mobile 按它注册 scheme，bot 按部署网络拼回跳链接。
// 同一网络的桌面 App 与 mobile App 声明同一个 scheme，两网各占一个，testnet 的授权回跳不会落进 mainnet App。
//
// 🔴 本文件也经 `@sigla/shared-kernel/app-scheme` 被 node 直接执行（`apps/desktop/appIdentity.mjs`、`apps/mobile/app.config.ts`），
// 只许写可擦除的 TS 语法（node 原生 type stripping），不许 import 运行时值——import 了就会把整个 kernel 拉进打包配置。

/** 与 `Network`（`./NetworkConfig`）同值；这里不 import 它，免得 node 直接执行时跟着解析 NetworkConfig。 */
export type AppNetwork = "mainnet" | "testnet";

export const APP_DEEP_LINK_SCHEMES = {
  mainnet: "sigla",
  testnet: "sigla-testnet",
} as const satisfies Record<AppNetwork, string>;

export type AppDeepLinkScheme = (typeof APP_DEEP_LINK_SCHEMES)[AppNetwork];

export function appDeepLinkSchemeOf(network: AppNetwork): AppDeepLinkScheme {
  return APP_DEEP_LINK_SCHEMES[network];
}
