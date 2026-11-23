import type { AppNetwork } from "@sigla/shared-kernel/app-scheme";

/**
 * 强制升级页的「去升级」落点（ADR-0319 §6 + ADR-0303 两个 App）：mainnet 跳 App Store，testnet 跳 TestFlight；Android 跳 Google Play。
 * 每个落点给一主一备：主链接是系统 scheme（直接拉起商店 / TestFlight App），打不开（没装 TestFlight 等）再开 https 版。
 */

/** App Store Connect 里两个 App 的 Apple ID，与 `eas.json` 各 submit profile 的 `ascAppId` 同值（单测对拍）。 */
export const ASC_APP_IDS: Readonly<Record<AppNetwork, string>> = {
  mainnet: "6835119912",
  testnet: "6835120216",
};

export interface UpgradeLinks {
  readonly primary: string;
  readonly fallback: string;
}

/** `packageName` = 本 App 的 Android 包名（运行时 `expo-application` 的 `applicationId`，两网两个包）。 */
export function upgradeLinks(
  network: AppNetwork,
  os: "ios" | "android",
  packageName: string,
): UpgradeLinks {
  if (os === "android") {
    const id = encodeURIComponent(packageName);
    return {
      primary: `market://details?id=${id}`,
      fallback: `https://play.google.com/store/apps/details?id=${id}`,
    };
  }
  const appId = ASC_APP_IDS[network];
  return network === "mainnet"
    ? {
        primary: `itms-apps://apps.apple.com/app/id${appId}`,
        fallback: `https://apps.apple.com/app/id${appId}`,
      }
    : {
        primary: `itms-beta://beta.itunes.apple.com/v1/app/${appId}`,
        fallback: `https://beta.itunes.apple.com/v1/app/${appId}`,
      };
}
