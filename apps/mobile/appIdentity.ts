// 按 HL 网络定 mobile App 身份（ADR-0303 §1 / §2）：`app.config.ts` 用它把网络推成 bundle id / 显示名 / 图标 / scheme / 关联域名，
// 两个网络是两个 App（Sigla / Sigla Testnet），能同装一台设备。形状对齐桌面的 `apps/desktop/appIdentity.mjs`。
// 唯一输入是 `EXPO_PUBLIC_HL_NETWORK`（eas.json 各 profile 钉死）；缺失或非法直接抛，不回落到任何一个网（与 bootstrap 同一口径）。
// iCloud 备份容器不在这里：金库插件按 bundle id 推 `iCloud.<bundle id>`（`modules/sigla-key-vault/app.plugin.js`），随 bundle id 自然分开。
//
// 🔴 本文件经 `app.config.ts` 被 Expo CLI 在 node 里直接执行：只 import 无运行时依赖的 `@sigla/shared-kernel/app-scheme`。
import { appDeepLinkSchemeOf, type AppNetwork } from "@sigla/shared-kernel/app-scheme";

export interface MobileAppIdentity {
  readonly network: AppNetwork;
  /** iOS bundle id 与 Android package 同值。 */
  readonly bundleId: string;
  /** 主屏显示名。 */
  readonly displayName: string;
  /** iOS 图标（不透明）与 Android adaptive 前景（透明，系统 mask）。 */
  readonly icon: string;
  readonly adaptiveIconForeground: string;
  /** URL scheme：与桌面同一张「网络 → scheme」表（ADR-0303 §3）。 */
  readonly scheme: string;
  /** iOS `applinks:` 与 Android App Links 共用的唯一关联域名：每个域名只认一个 App（ADR-0303 §4）。 */
  readonly associatedDomain: string;
}

export function parseMobileNetwork(raw: unknown): AppNetwork {
  if (raw === "mainnet" || raw === "testnet") return raw;
  throw new Error(
    `EXPO_PUBLIC_HL_NETWORK must be "mainnet" or "testnet", got ${JSON.stringify(raw) ?? "undefined"}. ` +
      "Set it in eas.json build profile env (EAS builds) or apps/mobile/.env.local (local dev).",
  );
}

export function mobileAppIdentity(network: AppNetwork): MobileAppIdentity {
  const isMainnet = network === "mainnet";
  return {
    network,
    bundleId: isMainnet ? "pro.sigla.mobile" : "pro.sigla.mobile.testnet",
    displayName: isMainnet ? "Sigla" : "Sigla Testnet",
    // 两个网络共用同一套图标，不加 TESTNET 角标（ADR-0342 修订 ADR-0303 §1）：靠 App 名区分
    icon: "./assets/icon.png",
    adaptiveIconForeground: "./assets/adaptive-icon.png",
    scheme: appDeepLinkSchemeOf(network),
    associatedDomain: isMainnet ? "sigla.pro" : "testnet.sigla.pro",
  };
}
