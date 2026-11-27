import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cwd } from "node:process";

import { test } from "vitest";

// 读 `pnpm build` 产出的 Vite manifest；`pnpm test` 先构建再跑 vitest。
const dist = resolve(cwd(), "apps/web/dist");
const manifestPath = resolve(dist, ".vite/manifest.json");

function readManifest() {
  assert.ok(
    existsSync(manifestPath),
    "缺少 apps/web/dist/.vite/manifest.json，先运行 pnpm build。",
  );
  return JSON.parse(readFileSync(manifestPath, "utf8"));
}

test("motion 特性包只经动态 import 加载，不进首屏 chunk", () => {
  const manifest = readManifest();
  const entry = Object.values(manifest).find((chunk) => chunk.isEntry);
  assert.ok(entry, "manifest 里没有入口 chunk");

  const features = "src/ui/motion/features.ts";
  assert.ok(manifest[features], "motion 特性包没有独立成 chunk");
  assert.ok(entry.dynamicImports?.includes(features), "入口应以动态 import 引用特性包");
  assert.ok(!entry.imports?.includes(features), "特性包不能被入口静态导入");

  // `dragSnapToOrigin` 只出现在 domMax 的拖拽特性里，用来确认特性代码没被打进入口。
  const entryCode = readFileSync(resolve(dist, entry.file), "utf8");
  const featuresCode = readFileSync(resolve(dist, manifest[features].file), "utf8");
  assert.ok(featuresCode.includes("dragSnapToOrigin"));
  assert.ok(!entryCode.includes("dragSnapToOrigin"));
});

test("生产构建不含组件 Gallery 路由与 fixture（SIGO-136）", () => {
  const manifest = readManifest();
  const galleryModules = Object.keys(manifest).filter(
    (source) => source === "gallery.html" || source.startsWith("src/gallery/"),
  );
  assert.deepEqual(galleryModules, [], "Gallery 模块进了生产 manifest");
  assert.ok(!existsSync(resolve(dist, "gallery.html")), "生产 dist 里出现 gallery.html");

  // fixture 与 Gallery 页的标记字面量不应出现在任何产物里。
  const markers = ["data-gallery-entry", "2026-11-20T09:30:00+08:00"];
  const textAssets = readdirSync(resolve(dist, "assets")).filter((file) =>
    /\.(?:js|css)$/.test(file),
  );
  for (const file of textAssets) {
    const code = readFileSync(resolve(dist, "assets", file), "utf8");
    for (const marker of markers) {
      assert.ok(!code.includes(marker), `${file} 含 Gallery 标记 ${marker}`);
    }
  }
});
