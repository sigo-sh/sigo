// Expo 动态配置（ADR-0303 §2，SIGLA-2411）：`app.json` 是两个网络共用的静态底座（版本号 / 插件 / OTA / EAS project），这里只叠加按网络
// 推出的 App 身份——一个 HL 网络就是一个 App：Sigla（`pro.sigla.mobile`）/ Sigla Testnet（`pro.sigla.mobile.testnet`），可同装一台设备。
//
// 唯一输入 `EXPO_PUBLIC_HL_NETWORK`（eas.json 各 profile 钉死；本地 dev 读 `.env.local`）；缺失或非法直接抛，不回落任何网。
// 身份字段全由 `mobileAppIdentity` 一张表给出；`expo.name` 留在 app.json 不随网络变，它只决定 CNG 原生工程名（`SiglaMobile`），主屏
// 显示名由 `withAppDisplayName` 覆盖（见该插件头注）。
import type { ConfigContext, ExpoConfig } from "expo/config";

import { mobileAppIdentity, parseMobileNetwork } from "./appIdentity.ts";

export default ({ config }: ConfigContext): ExpoConfig => {
  const identity = mobileAppIdentity(parseMobileNetwork(process.env.EXPO_PUBLIC_HL_NETWORK));
  const base = config as ExpoConfig;
  return {
    ...base,
    scheme: identity.scheme,
    icon: identity.icon,
    ios: {
      ...base.ios,
      bundleIdentifier: identity.bundleId,
      associatedDomains: [`applinks:${identity.associatedDomain}`],
    },
    android: {
      ...base.android,
      package: identity.bundleId,
      adaptiveIcon: {
        ...base.android?.adaptiveIcon,
        foregroundImage: identity.adaptiveIconForeground,
      },
      intentFilters: [
        {
          action: "VIEW",
          autoVerify: true,
          data: [{ scheme: "https", host: identity.associatedDomain, pathPrefix: "/pair/" }],
          category: ["BROWSABLE", "DEFAULT"],
        },
      ],
    },
    plugins: [
      ...(base.plugins ?? []),
      ["./plugins/withAppDisplayName", { displayName: identity.displayName }],
      // Sentry Expo 插件（ADR-0317）：给 Xcode 加 source map / dSYM 上传 build phase（Release 配置；Debug 自动跳过）。
      // org / auth token 不写进配置：由 `pnpm ship:build` 经环境变量注入（`SENTRY_AUTH_TOKEN` / `SENTRY_ORG`），
      // 缺 token 时 shipBuild 置 `SENTRY_DISABLE_AUTO_UPLOAD`，出包照常。
      ["@sentry/react-native/expo", { project: "sigla-mobile" }],
    ],
  };
};
