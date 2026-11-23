// 按 HL 网络定 App 身份（ADR-0210 §1）：electron-builder 打包配置与 electron-vite 的 main 构建共用这一份，
// 免得 bundle id / 深链 scheme 两处各写一遍漂移（main 侧要 bundle id 做 Windows 的 AppUserModelID，
// 系统通知靠它认 App；安装器按 scheme 注册深链，main 按它收链接）。
// 网络取构建期 `NETWORK`，缺省 testnet（第一版只发 testnet，ADR-0210 §8）。
// 深链 scheme 不在这里定义：与 mobile、bot 共用 `@sigla/shared-kernel/app-scheme` 一张「网络 → scheme」表（ADR-0303 §3）。
import { appDeepLinkSchemeOf } from "@sigla/shared-kernel/app-scheme";

/**
 * 安装包与更新清单的分发源：Cloudflare R2 bucket `sigla-desktop-releases` 挂的自定义域（ADR-0210 §7）。
 * 按网络分前缀 = 两个 App 各一条更新渠道，testnet App 永远不会收到 mainnet 包。
 */
export const DESKTOP_DOWNLOAD_ORIGIN = "https://download.sigla.pro";

/**
 * @returns {{
 *   network: "testnet" | "mainnet";
 *   appId: string;
 *   productName: string;
 *   packageName: string;
 *   artifactSlug: string;
 *   deepLinkScheme: string;
 *   updateFeedUrl: string;
 * }}
 */
export function desktopAppIdentity(network = process.env.NETWORK ?? "testnet") {
  if (network !== "testnet" && network !== "mainnet") {
    throw new Error(`NETWORK 只能是 testnet / mainnet，收到 ${network}`);
  }
  const isMainnet = network === "mainnet";
  return {
    network,
    appId: isMainnet ? "pro.sigla.desktop" : "pro.sigla.desktop.testnet",
    productName: isMainnet ? "Sigla" : "Sigla Testnet",
    // 写进包内 package.json 的 `name`：electron-updater 的下载缓存目录按它命名（`<name>-updater`），两网不能共用。
    packageName: isMainnet ? "sigla-desktop" : "sigla-desktop-testnet",
    // 安装包文件名前缀（不带空格，便于 CI 与下载链接引用）；发版 workflow 拼固定下载名也读它。
    artifactSlug: isMainnet ? "Sigla" : "Sigla-Testnet",
    // 两网 App 各占一个，同机不抢链接（ADR-0210 §6）；同一网络的 mobile App 与它同 scheme，靠不在同一台设备上（ADR-0303 §3 / §5）。
    deepLinkScheme: appDeepLinkSchemeOf(network),
    // electron-updater generic provider 的 feed：`latest-mac.yml` / `latest.yml` 与安装包同目录。
    updateFeedUrl: `${DESKTOP_DOWNLOAD_ORIGIN}/desktop/${network}`,
  };
}
