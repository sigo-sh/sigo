import { join, resolve } from "node:path";

import { app } from "electron";

import { DESKTOP_APP_ORIGIN } from "@sigla/desktop-bridge";

import { originOf } from "./navigation";

/**
 * 渲染层从哪来：
 * - 默认（含打包）：`app://sigla/` 读 web 的 `build:desktop` 产物（ADR-0210 §3）。打包时 electron-builder
 *   把产物打进 `app.asar` 的 `renderer/`（受 asar 完整性校验保护，ADR-0265 §3）；本地 dev 直接读 `apps/web/dist-desktop`。
 * - 仅未打包时可设 `SIGLA_DESKTOP_RENDERER_URL` 改连 web dev server（HMR）；该 server 须是桌面目标
 *   （`VITE_SIGLA_SHELL=desktop`），用 `pnpm -F desktop dev:hmr` 一起起，别连 web 壳的 7001。
 *   放行名单随之换成该 origin；打包产物忽略此变量，安装包永远只加载包内文件。
 */
export type RendererSource =
  { kind: "bundle"; origin: string; root: string } | { kind: "devServer"; origin: string };

/** `apps/web` 的 `build:desktop` 输出目录（相对 apps/desktop）。SIGLA-1762 产出，electron-builder 配置同引此值。 */
export const WEB_DESKTOP_BUILD_DIR = "../web/dist-desktop";

/** 渲染产物在 `app.asar` 内的目录（electron-builder `files` 的 `to`）。 */
export const PACKAGED_RENDERER_DIR = "renderer";

export function resolveRendererSource(): RendererSource {
  const devUrl = process.env["SIGLA_DESKTOP_RENDERER_URL"];
  if (!app.isPackaged && devUrl) {
    const origin = originOf(devUrl);
    if (!origin) throw new Error(`SIGLA_DESKTOP_RENDERER_URL 不是合法 URL：${devUrl}`);
    return { kind: "devServer", origin };
  }
  // 打包后 `app.getAppPath()` = `…/Resources/app.asar`；Electron 的 fs / `net.fetch(file://)` 都能透明读 asar 内文件。
  const root = app.isPackaged
    ? join(app.getAppPath(), PACKAGED_RENDERER_DIR)
    : resolve(app.getAppPath(), WEB_DESKTOP_BUILD_DIR);
  return { kind: "bundle", origin: DESKTOP_APP_ORIGIN, root };
}
