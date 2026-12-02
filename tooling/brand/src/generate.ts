/**
 * 从 `@sigo/brand` 的定稿几何导出全部品牌资产（`pnpm brand:generate`）：
 * 先写 SVG，再由 sharp 栅格化出 PNG，macOS `.icns` 由 PNG 直接拼装。输出确定，可重跑。
 * 参数与用途见 docs/design/decisions/0042-brand-mark-halftone-s.md。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { markSvg, NEBULA_SMALL, type MarkSvgOptions } from "@sigo/brand";
import sharp from "sharp";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/** 小尺寸版的分界：边长不超过它就用小尺寸版。 */
const SMALL_MAX = 32;
const BLACK = "#000000";
/** 标在图标底板里占的比例，和画板「应用图标」一致（128 的块里标 96）。 */
const MARK_IN_ICON = 0.75;
/** 圆角块的圆角与边长之比，和画板图标一致。 */
const ICON_CORNER = 0.225;

/** 桌面应用图标（macOS）：1024 画布里 824 的圆角底板（Apple 图标模板），标占底板 75%。 */
function macIcon(size: number): MarkSvgOptions {
  const plate = (size * 824) / 1024;
  const frame = {
    size,
    box: plate * MARK_IN_ICON,
    plate: {
      color: BLACK,
      inset: (size - plate) / 2,
      radius: plate * ICON_CORNER,
      stroke: { color: "rgba(255,255,255,0.14)", width: Math.max(1, plate / 128) },
    },
  };
  return size <= SMALL_MAX
    ? { ...frame, variant: "small", paint: { kind: "mono", color: NEBULA_SMALL } }
    : { ...frame, variant: "main", paint: { kind: "nebula" } };
}

/** 方形满版图标（iOS 主屏、apple-touch-icon）：系统自己切圆角，黑底，标占 75%。 */
function squareIcon(size: number): MarkSvgOptions {
  return {
    size,
    variant: "main",
    paint: { kind: "nebula" },
    box: size * MARK_IN_ICON,
    plate: { color: BLACK },
  };
}

/** 浏览器标签页 PNG 退路：黑色圆角块加白色小尺寸版，深浅标签栏都看得清。 */
function faviconPng(size: number): MarkSvgOptions {
  return {
    size,
    variant: "small",
    paint: { kind: "mono", color: "#FFFFFF" },
    box: size * MARK_IN_ICON,
    plate: { color: BLACK, radius: size * ICON_CORNER },
  };
}

/** favicon SVG：小尺寸版单色，浅色标签栏黑、深色标签栏白。 */
const FAVICON_SVG: MarkSvgOptions = {
  size: 24,
  variant: "small",
  paint: { kind: "mono", color: BLACK },
  style: "@media (prefers-color-scheme: dark){.mark{fill:#FFFFFF}}",
};

/**
 * Android 自适应图标前景：108dp 画布，系统遮罩只保证中间 66dp 的圆可见。
 * 标的外圆直径 = box × 21 / 24，取 box = 0.625 × 画布，外圆落在安全圆内。
 */
function androidForeground(size: number): MarkSvgOptions {
  return { size, variant: "main", paint: { kind: "nebula" }, box: size * 0.625 };
}

/**
 * `png` 有值时栅格化成 PNG（边长取 `svg.size`），否则写 SVG。
 * `opaque` 去掉 alpha 通道：满版黑底的 iOS 主屏图标和 apple-touch-icon，App Store 不收带 alpha 的图标。
 */
type Output = { path: string; svg: MarkSvgOptions; png?: "alpha" | "opaque" };

const OUTPUTS: Output[] = [
  // 母版：其他场景（文档、官网、画板）引用。
  {
    path: "packages/brand/assets/mark.svg",
    svg: { size: 24, variant: "main", paint: { kind: "mono", color: "currentColor" } },
  },
  {
    path: "packages/brand/assets/mark-small.svg",
    svg: { size: 24, variant: "small", paint: { kind: "mono", color: "currentColor" } },
  },
  {
    path: "packages/brand/assets/mark-nebula.svg",
    svg: { size: 24, variant: "main", paint: { kind: "nebula" } },
  },
  { path: "packages/brand/assets/app-icon-macos.svg", svg: macIcon(1024) },
  // Web
  { path: "apps/web/public/favicon.svg", svg: FAVICON_SVG },
  { path: "apps/web/public/favicon-32.png", svg: faviconPng(32), png: "alpha" },
  { path: "apps/web/public/favicon-16.png", svg: faviconPng(16), png: "alpha" },
  { path: "apps/web/public/apple-touch-icon.png", svg: squareIcon(180), png: "opaque" },
  // 手机（Expo app.json 引用）
  { path: "apps/mobile/assets/icon.png", svg: squareIcon(1024), png: "opaque" },
  { path: "apps/mobile/assets/adaptive-icon.png", svg: androidForeground(1024), png: "alpha" },
];

/** macOS `.icns` 条目：OSType 与像素边长。 */
const ICNS_ENTRIES: [string, number][] = [
  ["icp4", 16],
  ["icp5", 32],
  ["ic11", 32],
  ["ic12", 64],
  ["ic07", 128],
  ["ic13", 256],
  ["ic08", 256],
  ["ic14", 512],
  ["ic09", 512],
  ["ic10", 1024],
];

async function rasterize(options: MarkSvgOptions, opaque = false): Promise<Buffer> {
  const image = sharp(Buffer.from(markSvg(options))).resize(options.size, options.size);
  return (opaque ? image.flatten({ background: BLACK }) : image)
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/** `.icns` 的 8 字节块头：4 字节 OSType + 4 字节含头总长（大端）。 */
function icnsHeader(type: string, bodyLength: number): Buffer {
  const header = Buffer.alloc(8);
  header.write(type, 0, "ascii");
  header.writeUInt32BE(bodyLength + 8, 4);
  return header;
}

/** 把 PNG 条目拼成 `.icns`：`icns` 头 + 每条 4 字节类型 + 4 字节长度 + PNG 数据。 */
async function icns(): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for (const [type, size] of ICNS_ENTRIES) {
    const png = await rasterize(macIcon(size));
    chunks.push(icnsHeader(type, png.length), png);
  }
  const body = Buffer.concat(chunks);
  return Buffer.concat([icnsHeader("icns", body.length), body]);
}

function write(path: string, data: string | Buffer) {
  const target = join(ROOT, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, data);
  console.log(`写入 ${path}`);
}

for (const output of OUTPUTS) {
  write(
    output.path,
    output.png ? await rasterize(output.svg, output.png === "opaque") : markSvg(output.svg),
  );
}
write("apps/desktop/build/icon.icns", await icns());
