import { appConnectReturnUrl } from "@sigla/connectors/shell";

import { platformRuntime } from "../../boot/platformRuntime";

/**
 * 本 App 的连接授权回跳地址（ADR-0295 §5，ADR-0303 §3）：`sigla://connections/done`（Sigla）/ `sigla-testnet://connections/done`
 * （Sigla Testnet）。scheme 取自本包的构建网络（bootstrap 已按 `EXPO_PUBLIC_HL_NETWORK` 锁定），与 bot 按部署网络拼的回跳同一张表——
 * 两个 App 同装一台设备时，认证会话只截自己网络的回跳。
 */
export function mobileConnectReturnUrl(): string {
  return appConnectReturnUrl(platformRuntime.network.getCurrentNetwork());
}

/**
 * 连接授权的回跳（SIGLA-2392，ADR-0295 §5）。iOS 由认证会话截住、到不了这里；Android 的 Custom Tabs 会把它同时当深链交给 App。
 * 运行中收到 → 忽略（`""`，Expo Router 不导航；发起页的认证会话已经收到结果）；冷启动收到（授权途中 App 被杀了）→ 打开连接页，连接
 * 已按草稿里的勾选落好授予。不是本网络 App 的这个链接 → null，交给别的规则。
 */
export function connectionsReturnPath(path: string, initial: boolean): string | null {
  let url: URL;
  let expected: URL;
  try {
    url = new URL(path);
    expected = new URL(mobileConnectReturnUrl());
  } catch {
    return null;
  }
  if (
    url.protocol !== expected.protocol ||
    url.host !== expected.host ||
    url.pathname.replace(/\/$/, "") !== expected.pathname
  ) {
    return null;
  }
  return initial ? "/bot-connections" : "";
}
