/* eslint-disable no-console -- 一次性生成脚本，需要在终端打印产物 */
// Twin Candles 各端资产的生成脚本（ADR-0342）。一次性生成、产物入库，不进构建流程：
// 品牌资产要跟着 commit 才 review 得到。改了 src/ 的几何后重跑 `pnpm -F @sigla/brand gen:assets`，
// 再跑 `node apps/mobile/scripts/gen-icons.mjs` 合成 mobile 图标与开屏。
//
// 光栅化用 Playwright（本仓 e2e 已装）：3D 图标靠 SVG 光照滤镜，sharp / librsvg 渲染不全。
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

import { lockupSvg, macIconSvg, markSvg, solidSvg, tileSvg } from "../src/index";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, "..");
const root = join(pkg, "..", "..");
const assets = join(pkg, "assets");

async function write(path: string, data: string | Buffer) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
  console.log("✓", path.replace(root + "/", ""));
}

// ---------- 规范 SVG（入库，供各端与设计稿取用） ----------
const svgs: Record<string, string> = {
  "mark.svg": markSvg({ tier: "M" }),
  "mark-l.svg": markSvg({ tier: "L", id: "sigla-mark-l" }),
  "lockup.svg": lockupSvg(),
  "icon-3d.svg": solidSvg({ background: "tile" }),
  "icon-3d-fg.svg": solidSvg({ background: "none", id: "s3d-fg" }),
};
for (const tier of ["L", "M", "S"] as const) {
  for (const tone of ["dark", "light"] as const) {
    svgs[`tile-${tier.toLowerCase()}-${tone}.svg`] = tileSvg({ tier, tone });
  }
}
for (const [name, svg] of Object.entries(svgs)) await write(join(assets, name), svg + "\n");

// ---------- 光栅化 ----------
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function png(svg: string, size: number): Promise<Buffer> {
  await page.setViewportSize({ width: size, height: size });
  const sized = svg.replace(/^<svg /, `<svg width="${size}" height="${size}" `);
  await page.setContent(
    `<!doctype html><html><body style="margin:0;background:transparent">${sized}</body></html>`,
  );
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}

// mobile 合成用的原料（apps/mobile/scripts/gen-icons.mjs 读取）
await write(
  join(assets, "png/icon-3d-1024.png"),
  await png(solidSvg({ background: "tile" }), 1024),
);
await write(
  join(assets, "png/icon-3d-fg-1024.png"),
  await png(solidSvg({ background: "none" }), 1024),
);
await write(
  join(assets, "png/mark-white-1024.png"),
  await png(markSvg({ tier: "L", color: "#f3f3ef" }), 1024),
);

// ---------- 各端产物 ----------
const favicon = tileSvg({ tier: "S", tone: "dark" }) + "\n";
await write(join(root, "apps/web/public/favicon.svg"), favicon);
await write(join(root, "apps/ops/public/favicon.svg"), favicon);
await write(join(root, "apps/web/src/assets/icons/logo.svg"), lockupSvg() + "\n");
await write(
  join(root, "apps/web/public/assets/images/logo-512.png"),
  await png(tileSvg({ tier: "L", tone: "dark" }), 512),
);
await write(join(root, "apps/desktop/resources/icon.png"), await png(macIconSvg(), 1024));

// favicon.ico：16 / 32 用 S 档，48 用 M 档（ICO 内嵌 PNG）
const icoEntries = [
  { size: 16, data: await png(tileSvg({ tier: "S" }), 16) },
  { size: 32, data: await png(tileSvg({ tier: "S" }), 32) },
  { size: 48, data: await png(tileSvg({ tier: "M" }), 48) },
];
await write(join(root, "apps/web/public/favicon.ico"), ico(icoEntries));

await browser.close();

function ico(entries: { size: number; data: Buffer }[]): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(16 * entries.length);
  let offset = 6 + dir.length;
  entries.forEach((e, i) => {
    const o = i * 16;
    dir.writeUInt8(e.size >= 256 ? 0 : e.size, o);
    dir.writeUInt8(e.size >= 256 ? 0 : e.size, o + 1);
    dir.writeUInt8(0, o + 2);
    dir.writeUInt8(0, o + 3);
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(e.data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += e.data.length;
  });
  return Buffer.concat([header, dir, ...entries.map((e) => e.data)]);
}
/* eslint-enable no-console -- 配对 file-level disable */
