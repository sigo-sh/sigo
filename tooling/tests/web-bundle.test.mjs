import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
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

test("SPA 壳 index.html 没有内联脚本（CSP 只放行同源 script-src 'self'）", () => {
  const html = readFileSync(resolve(dist, "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length > 0, "SPA 壳里没有脚本");
  for (const [tag, attrs = "", body] of scripts) {
    assert.match(attrs, /\ssrc="\/[^"]+"/, `内联脚本：${tag.slice(0, 80)}`);
    assert.equal(body.trim(), "", `外链脚本不该带内容：${tag.slice(0, 80)}`);
    // 入口模块不能 async：外链的壳脚本要先执行完，否则水合与预渲染的壳对不上（React #418）。
    if (/\stype="module"/.test(attrs))
      assert.doesNotMatch(attrs, /\sasync\b/, `入口模块带 async：${tag.slice(0, 80)}`);
  }
});
