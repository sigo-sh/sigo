import { createRequire } from "node:module";

import { sentryVitePlugin } from "@sentry/vite-plugin";
import { defineConfig } from "electron-vite";

import { assertMainnetSentryBuild } from "@sigla/observability/build";

import { desktopAppIdentity } from "./appIdentity.mjs";

// 只构建 main + preload：渲染层是 apps/web 的 build:desktop 产物，经 `app://sigla/` 从包内读（ADR-0210 §2/§3），
// 不在这里起 renderer。
//
// `externalizeDeps: false`：workspace 包（@sigla/desktop-bridge 等）是 TS 源、不出 JS 构建物，必须打进 bundle；
// 全部依赖内联后安装包里零 node_modules，electron-builder 也不必在 hoisted monorepo 里收集依赖树。
// electron 本身与 node builtin 由 electron-vite 恒外置。
const { appId, deepLinkScheme } = desktopAppIdentity();
const network = process.env["NETWORK"] ?? "testnet";

// Sentry（ADR-0317，SIG-58）：main 进程的 DSN 是打包期常量——与渲染层同一个变量 `SIGLA_PUBLIC_SENTRY_DSN`
//（打桌面包时给 `sigla-desktop` 项目的 DSN），缺失 = 不初始化。release 与渲染层（apps/web vite.config.mts）同一公式：
// `sigla-desktop@<SIGLA_DESKTOP_VERSION 或 package.json version>+<SIGLA_RELEASE_SHA 或 local>`。
const desktopVersion =
  process.env["SIGLA_DESKTOP_VERSION"] ||
  (createRequire(import.meta.url)("./package.json") as { version: string }).version;
const sentryRelease = `sigla-desktop@${desktopVersion}+${process.env["SIGLA_RELEASE_SHA"] || "local"}`;

// main 的 source map 上传：同时给了 `SENTRY_AUTH_TOKEN` 与 `SENTRY_ORG` 才开；开了才出 map（`hidden`：产物不带
// sourceMappingURL 注释），上传后删掉——electron-builder `files` 另有 `!**/*.map` 兜底，安装包里永远没有 `.map`。
const sentryAuthToken = process.env["SENTRY_AUTH_TOKEN"];
const sentryOrg = process.env["SENTRY_ORG"];
const sentryUpload =
  sentryAuthToken && sentryOrg ? { authToken: sentryAuthToken, org: sentryOrg } : null;
const uploadSourceMaps = sentryUpload !== null;
if (sentryAuthToken && !sentryOrg) {
  console.warn(
    "[sentry] 给了 SENTRY_AUTH_TOKEN 但缺 SENTRY_ORG：本次构建不生成、不上传 main 的 source map。",
  );
}

export default defineConfig({
  main: {
    // Windows AppUserModelID 要与安装器写进开始菜单快捷方式的 appId 一致，否则系统通知不显示（src/main/index.ts）。
    // 深链 scheme 与安装器注册的一致，main 只收这一个（src/main/index.ts）。
    define: {
      __SIGLA_APP_ID__: JSON.stringify(appId),
      __SIGLA_DEEP_LINK_SCHEME__: JSON.stringify(deepLinkScheme),
      // S14 实测包（签名 + 公证）要能弹出加固确认窗：只有显式设了才在打包版留调试菜单（ADR-0275 §3）。
      __SIGLA_CONFIRM_PROBE__: JSON.stringify(process.env["SIGLA_DESKTOP_CONFIRM_PROBE"] === "1"),
      __SIGLA_NETWORK__: JSON.stringify(network),
      __SIGLA_SENTRY_DSN__: JSON.stringify(process.env["SIGLA_PUBLIC_SENTRY_DSN"] ?? ""),
      __SIGLA_SENTRY_RELEASE__: JSON.stringify(sentryRelease),
      // 本地验证包才设（与渲染层同一个 `SIGLA_PUBLIC_SENTRY_PROBE`）：启动后上报一条探针错误，验 main 的 source map 还原。
      __SIGLA_SENTRY_PROBE__: JSON.stringify(process.env["SIGLA_PUBLIC_SENTRY_PROBE"] === "1"),
    },
    plugins: [
      // mainnet 打包 fail-closed（ADR-0317，SIG-60）：只在 build 时判（dev 不受影响）。
      {
        name: "sigla-sentry-mainnet-guard",
        apply: "build",
        buildStart() {
          assertMainnetSentryBuild({
            target: "desktop-main",
            network,
            dsn: process.env["SIGLA_PUBLIC_SENTRY_DSN"],
            authToken: sentryAuthToken,
            org: sentryOrg,
            probe: process.env["SIGLA_PUBLIC_SENTRY_PROBE"] === "1",
          });
        },
      },
      ...(sentryUpload
        ? [
            sentryVitePlugin({
              ...sentryUpload,
              project: "sigla-desktop",
              release: { name: sentryRelease },
              sourcemaps: { filesToDeleteAfterUpload: ["./out/main/**/*.map"] },
              telemetry: false,
            }),
          ]
        : []),
    ],
    build: {
      externalizeDeps: false,
      sourcemap: uploadSourceMaps ? "hidden" : false,
      // 执行器（utilityProcess，ADR-0265 §1）与 main 同目录出一个独立入口：out/main/executor.js。
      rolldownOptions: {
        input: { index: "src/main/index.ts", executor: "src/executor/index.ts" },
      },
    },
  },
  preload: {
    build: {
      externalizeDeps: false,
      // `sandbox: true` 的 preload 只能是单文件 CJS（不能 require 本地模块、不支持 ESM）。
      rolldownOptions: {
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
});
