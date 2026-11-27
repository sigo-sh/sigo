import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cwd } from "node:process";

import { test } from "vitest";

import { assertShellScriptsExternal } from "../../apps/web/shell-csp-plugin.ts";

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

test("SPA 壳 index.html 没有内联脚本（CSP 只放行同源 script-src 'self'）", () => {
  const html = readFileSync(resolve(dist, "index.html"), "utf8");
  // 只按开标签判断（大小写不限）：属性值里带 `>`、单引号属性等写法要么认出 src，要么在这里失败。
  const tags = [...html.matchAll(/<script\b[^>]*>/gi)].map(([tag]) => tag);
  assert.ok(tags.length > 0, "SPA 壳里没有脚本");
  for (const tag of tags) {
    const src = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    assert.ok(src, `内联脚本：${tag.slice(0, 80)}`);
    const path = src[1] ?? src[2] ?? src[3] ?? "";
    assert.match(path, /^\/(?!\/)/, `脚本不是同源路径：${tag.slice(0, 80)}`);
    assert.ok(existsSync(resolve(dist, path.slice(1))), `脚本文件不在产物里：${path}`);
    // 入口模块不能 async：外链的壳脚本要先执行完，否则水合与预渲染的壳对不上（React #418）。
    if (/\stype\s*=\s*["']?module\b/i.test(tag))
      assert.doesNotMatch(tag, /\sasync\b/i, `入口模块带 async：${tag.slice(0, 80)}`);
  }
  for (const [tag, body] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi))
    assert.equal(body.trim(), "", `外链脚本不该带内容：${tag.slice(0, 80)}`);
  assert.doesNotMatch(html, /<[a-z][^>]*\son[a-z]+\s*=/i, "SPA 壳里有内联事件属性");
});

test("壳改写后的检查拦下改写正则认不出的内联脚本和内联事件", () => {
  const ok = '<script src="/a.js"></script><script type="module" src="/b.js"></script>';
  assert.doesNotThrow(() => assertShellScriptsExternal(ok));
  for (const bad of [
    '<script data-x="a>b">alert(1)</script>',
    "<SCRIPT>alert(1)</SCRIPT>",
    "<script type='module'>import('/x.js')</script>",
    '<script src="/a.js">alert(1)</script>',
    '<img src="/x.png" onerror="alert(1)">',
    '<body ONLOAD="alert(1)">',
  ])
    assert.throws(() => assertShellScriptsExternal(bad), Error, bad);
});
