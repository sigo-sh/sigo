import { Platform } from "react-native";
import { nativeApplicationVersion } from "expo-application";

import {
  createClientVersionStatus,
  installClientVersionTransport,
  type ClientAppVersion,
} from "@sigla/client-version";

import {
  siglaApiOrigin,
  siglaBotOrigin,
  siglaExecutionOrigin,
  siglaStrategyOrigin,
} from "../api/siglaOrigins";

/**
 * mobile 的最低客户端版本闸接线（ADR-0319 §6）：自家 api / bot / strategy 的请求带 `X-Sigla-App-Version: ios|android/<原生版本>`、
 * WS 带 `sigla_app`；被 426 拒后进强制升级页（`ForcedUpgradeGate`），传输层不再发自家请求。
 * 版本 = 原生 App 的营销版本（`CFBundleShortVersionString` / `versionName`）：OTA 只换 JS、不换它（`runtimeVersion.policy =
 * appVersion`），线按原生版本设。
 */

export const mobileClientVersionStatus = createClientVersionStatus();

export function mobileAppVersion(): ClientAppVersion {
  return {
    platform: Platform.OS === "android" ? "android" : "ios",
    // 取不到（非原生环境）报一个必然低于任何线的值，宁可被拒也不冒充新版本。
    version: nativeApplicationVersion ?? "0.0.0",
  };
}

/** bootstrap 里、任何业务请求之前调一次（网络已由 boot/platformRuntime 定好，origin 按当前网络取）。 */
export function installMobileClientVersion(): () => void {
  return installClientVersionTransport({
    appVersion: mobileAppVersion(),
    origins: [siglaApiOrigin(), siglaBotOrigin(), siglaStrategyOrigin(), siglaExecutionOrigin()],
    onUnsupported: mobileClientVersionStatus.report,
  });
}
