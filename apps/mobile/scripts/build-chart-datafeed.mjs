#!/usr/bin/env node
/* eslint-disable no-console -- Node 构建脚本，console 即输出手段 */
// 把 WebView datafeed 入口（webview-src/datafeed.ts）打成浏览器 IIFE，随 chart assets 发。
// 复用 @sigla/charting-library/datafeed 的平台中立 adapter，浏览器 target。
// 用法：node scripts/build-chart-datafeed.mjs （或 pnpm -F mobile build:chart-datafeed）
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, "..");
const entry = join(mobileRoot, "webview-src/datafeed.ts");
const outfile = join(mobileRoot, "assets/chart/datafeed.jsbundle");

const result = await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2022", "safari16"], // 现代 WKWebView（iOS16+）；勿降级到 es2020（HL SDK 解构 esbuild 降不了）
  minify: true,
  legalComments: "none",
  logLevel: "info",
  metafile: true,
  // 浏览器无 process：给依赖里可能的 process.env 引用兜底
  define: { "process.env.NODE_ENV": '"production"' },
});

const bytes = Object.values(result.metafile.outputs)[0]?.bytes ?? 0;
console.log(`✓ datafeed bundle → assets/chart/datafeed.jsbundle (${(bytes / 1024).toFixed(1)} KB)`);
/* eslint-enable no-console -- 配对上方文件级 disable */
