#!/usr/bin/env node
/* eslint-disable no-console -- Node 构建脚本，console 即输出手段 */
// 把 TradingView Charting Library vendor（standalone shell + bundles/）打成单个 zip 资产，
// 供 mobile app 首启解压进沙箱后以 file:// 加载（见 .scratch/mobile-chart-kline/PRD.md M0）。
// 只收 WebView host 运行时真正需要的文件：standalone.js + 整个 bundles/（shell 运行时按 hash 动态拉）。
// 用法：node scripts/pack-chart-library.mjs  （或 pnpm -F mobile pack:chart-library）
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { zipSync } from "fflate";

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, "..");
const vendorDir = join(mobileRoot, "../../packages/charting-library/vendor/v27");
const outDir = join(mobileRoot, "assets/chart");
const outZip = join(outDir, "chart-library.zip");

// 递归收集 zip 条目（相对 vendorDir 的 posix 路径 → 字节）
function collect(dir, base, acc) {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    const st = statSync(abs);
    if (st.isDirectory()) collect(abs, base, acc);
    else acc[relative(base, abs).split("\\").join("/")] = new Uint8Array(readFileSync(abs));
  }
}

const entries = {};
// 1) standalone shell（WebView host 直嵌用的全局构建）
entries["charting_library.standalone.js"] = new Uint8Array(
  readFileSync(join(vendorDir, "charting_library.standalone.js")),
);
// 2) bundles/（shell 运行时动态加载的 582 个 js/css/图标）
collect(join(vendorDir, "bundles"), vendorDir, entries);

const fileCount = Object.keys(entries).length;
const rawBytes = Object.values(entries).reduce((n, u) => n + u.byteLength, 0);

// 固定 mtime（2024-01-01，须 ≥1980 zip epoch）保证确定性输出（同输入 → 同 zip，利于缓存/校验）
const zipped = zipSync(entries, { level: 6, mtime: new Date(Date.UTC(2024, 0, 1)) });

mkdirSync(outDir, { recursive: true });
writeFileSync(outZip, zipped);

const mb = (n) => (n / 1024 / 1024).toFixed(2);
console.log(`✓ 打包 ${fileCount} 个文件`);
console.log(`  原始 ${mb(rawBytes)}MB → zip ${mb(zipped.byteLength)}MB`);
console.log(`  → ${relative(mobileRoot, outZip)}`);
/* eslint-enable no-console -- 配对上方文件级 disable */
