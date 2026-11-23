/* eslint-disable no-console -- 一次性构建脚本，需向终端打印产物进度 */
// App 图标 / Android adaptive / 开屏 logo 的合成脚本（sharp）。
// 原料来自 @sigla/brand（ADR-0342，Twin Candles）：先 `pnpm -F @sigla/brand gen:assets` 出光栅原料，再跑本脚本：
//   - icon-3d-1024.png     3D 图标格（深色渐变底 + 双烛），iOS 主图标直接用
//   - icon-3d-fg-1024.png  透明底的 3D 双烛，Android adaptive 前景用
//   - mark-white-1024.png  平面挖空标（白），开屏用
// 产物提交进 assets/，由 appIdentity.ts 按网络接线；改动品牌后重跑：node scripts/gen-icons.mjs
// 两个网络（Sigla / Sigla Testnet）共用同一套图标，不加 TESTNET 角标，靠 App 名区分（ADR-0342 修订 ADR-0303 §1）。
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

const here = dirname(fileURLToPath(import.meta.url));
const assets = join(here, "..", "assets");
const brand = join(here, "..", "..", "..", "packages", "brand", "assets", "png");

const BG = "#030303"; // 对齐 app bg（apps/mobile/palette background）

const tile = join(brand, "icon-3d-1024.png");
// trim 去透明内边距 → 紧致 bbox，后续用 ratio 精确控制留白（投影是半透明的，阈值放宽免得被当成内容）。
const fg = await sharp(join(brand, "icon-3d-fg-1024.png")).trim({ threshold: 40 }).toBuffer();
const markWhite = await sharp(join(brand, "mark-white-1024.png")).trim().toBuffer();

/** 把 `art` 等比缩到透明画布的 `ratio` 内居中。 */
async function compose({ size, art, ratio, out }) {
  const box = Math.round(size * ratio);
  const fitted = await sharp(art)
    .resize({ width: box, height: box, fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .toBuffer();
  await sharp({
    create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([
      { input: fitted, top: Math.round((size - box) / 2), left: Math.round((size - box) / 2) },
    ])
    .png()
    .toFile(join(assets, out));
  console.log("✓", out, `${size}×${size}`);
}

// iOS app icon：3D 图标格原样（已按光学居中排好），只去 alpha（iOS 图标禁 alpha 通道）。
await sharp(tile).flatten({ background: BG }).png().toFile(join(assets, "icon.png"));
console.log("✓ icon.png 1024×1024");
// Android adaptive 前景：透明，双烛占 58%（留足系统 mask 安全区）。
await compose({ size: 1024, art: fg, ratio: 0.58, out: "adaptive-icon.png" });
// 开屏 logo：透明平面挖空标，splash 插件用 imageWidth 缩放居中；眼睛与分隔缝透出开屏底色。
await compose({ size: 1024, art: markWhite, ratio: 0.42, out: "splash-icon.png" });
/* eslint-enable no-console -- 配对 file-level disable（disable-enable-pair） */
