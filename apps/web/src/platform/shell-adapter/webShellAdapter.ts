import { WEB_DEV_RELEASE } from "@sigla/client-version";

import { webAgentKeyStorage } from "@/platform/auth/agentKeyStorage";
import { WEB_CONNECT_AUTH_PORT } from "@/platform/bot/connectAuthWindow";
import { webRelease } from "@/platform/shell/env";

import type { ShellAdapter } from "./shellAdapter";

/** 浏览器壳（`build`，部署到 Cloudflare）。 */
export const webShellAdapter: ShellAdapter = {
  clientAppVersion: () => ({ platform: "web", version: webRelease ?? WEB_DEV_RELEASE }),
  pairingClient: "web",
  agentKeyStorage: webAgentKeyStorage,
  titleBar: null,
  systemNotifications: null,
  deepLinks: null,
  appUpdates: null,
  securityNotices: null,
  desktopNode: null,
  connectAuth: WEB_CONNECT_AUTH_PORT,
};
