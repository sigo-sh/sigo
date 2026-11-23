import { join } from "node:path";

import type { DesktopSandboxProfileInput } from "@sigla/execution-target/server";

import { desktopAppIdentity } from "../../../appIdentity.mjs";

/**
 * 执行器启动与 relay 安装的纯函数（规格 §1，ADR-0265 §1）。Electron / fs 的装配在 `desktopNodeMain.ts`。
 */

/** 执行器只拿到这些环境变量：不继承 `ELECTRON_*` / `NODE_OPTIONS` / Sigla 自己的变量。 */
const EXECUTOR_ENV_KEYS = ["HOME", "USER", "LOGNAME", "PATH", "TMPDIR", "LANG", "LC_ALL", "SHELL"];

export function executorEnv(
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const key of EXECUTOR_ENV_KEYS) {
    const value = env[key];
    if (value !== undefined) clean[key] = value;
  }
  return clean;
}

/** Native Messaging 宿主名：每个网络的 App 一个（扩展两个都连）。 */
export function relayHostName(appId: string): string {
  return `${appId}.relay`;
}

/** 本用户专属的 relay 目录（userData 下，0700）：socket 与指向随包 relay 的符号链接都在这里。 */
export function relayPaths(userData: string): { dir: string; socket: string; launcher: string } {
  const dir = join(userData, "relay");
  return { dir, socket: join(dir, "relay.sock"), launcher: join(dir, "sigla-relay") };
}

/** Chrome 的 Native Messaging 清单（macOS 用户级目录）。只放行 Sigla 扩展。 */
export function nativeHostManifest(input: {
  readonly appId: string;
  readonly launcher: string;
  readonly extensionIds: readonly string[];
}): { path: string; contents: string } {
  const name = relayHostName(input.appId);
  return {
    path: join(
      "Library",
      "Application Support",
      "Google",
      "Chrome",
      "NativeMessagingHosts",
      `${name}.json`,
    ),
    contents: `${JSON.stringify(
      {
        name,
        description: "Sigla relay",
        path: input.launcher,
        type: "stdio",
        allowed_origins: input.extensionIds.map((id) => `chrome-extension://${id}/`),
      },
      null,
      2,
    )}\n`,
  };
}

/**
 * Sigla 扩展的 ID：unpacked 开发版由 manifest `key` 钉住；Chrome Web Store 上架后的 ID 送审后补进来（规格 §12 A4）。
 */
export const SIGLA_EXTENSION_IDS = ["pcflfndmpelhmmoddkcdideaikohebgb"] as const;

/** 正在跑的 .app 包（从可执行文件路径往上找）；不在 .app 里（如 Linux）→ null。 */
export function appBundleOf(execPath: string): string | null {
  const marker = ".app/Contents/MacOS/";
  const index = execPath.indexOf(marker);
  return index === -1 ? null : execPath.slice(0, index + ".app".length);
}

/**
 * H2 黑名单的输入（规格 §5.2，SIGLA-2254）：两个网络的 App 都算进来——testnet 包里的模型子进程也碰不到 mainnet 的 userData，
 * 反之亦然。正在跑的包、本次 userData（开发期 / e2e 自定义目录）一并拒。
 */
export function sandboxProfileInput(input: {
  readonly home: string;
  /** `app.getPath("appData")`（`~/Library/Application Support`）。 */
  readonly appData: string;
  readonly userData: string;
  readonly execPath: string;
  /** 文件 helper：Sigla.app 里唯一放行 exec 的可执行文件。 */
  readonly helperPath: string;
}): DesktopSandboxProfileInput {
  const identities = [desktopAppIdentity("mainnet"), desktopAppIdentity("testnet")];
  const running = appBundleOf(input.execPath);
  const chromeDataRoot = join(input.appData, "Google", "Chrome");
  return {
    appBundles: [
      ...(running === null ? [] : [running]),
      ...identities.flatMap(({ productName }) => [
        join("/Applications", `${productName}.app`),
        join(input.home, "Applications", `${productName}.app`),
      ]),
    ],
    userDataDirs: [
      input.userData,
      ...identities.map(({ productName }) => join(input.appData, productName)),
    ],
    chromeDataRoot,
    extensionIds: [...SIGLA_EXTENSION_IDS],
    nativeMessagingManifests: identities.map(({ appId }) =>
      join(chromeDataRoot, "NativeMessagingHosts", `${relayHostName(appId)}.json`),
    ),
    socketDirs: [relayPaths(input.userData).dir],
    appleEventTargets: identities.map(({ appId }) => appId),
    allowedExecutables: [input.helperPath],
  };
}
