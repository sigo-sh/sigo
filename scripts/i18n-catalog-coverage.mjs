#!/usr/bin/env node
// i18n-catalog-coverage.mjs
// i18n catalog 覆盖探针：凡用了 @lingui macro 的包，其 src 必须被源 catalog（packages/i18n-catalog）的 include 覆盖。
//
// 根因背景（2026-06-30）：Lingui `<Trans>`/`t` 在生产构建剥离 inline fallback message，
// 未被 extract 覆盖的 message 渲染成裸 hash id（如 "ZU3zZC"）。dev 因保留 fallback 而掩盖，
// 只在 prod 暴露——outcome/spot/account/widgets 四个包用了 i18n 却从无 catalog，
// 部署后整片文案显示 hash 给用户。本探针把「用了 macro 却没进 catalog」从无声变 CI 红。
//
// ADR-0095 后判据变形（不是变弱）：文案 catalog 已收敛成 apps/web 单份，包不再自持 .po，
// 故「有没有自己的 catalog」不再是判据，「src 在不在 app catalog 的 include 里」才是。
// 同时加一道**孤儿检测**：包内不许再出现 `locales/` 目录——残留的旧 catalog 不会被 extract
// 维护，会慢慢腐烂成一份没人更新的假译文。
//
// 刻意断**产物**而非接线：不 import lingui.config、不解析它的 include，而是直接看 extract 出来的
// en-US catalog 里有没有指回该包的 `#:` 引用行。这样连「自动发现（usesLinguiMacro）自身失效」
// 「include 写了但 extract 没真跑」这类二阶失效一起抓住——单一事实源探针抓不到它们。
//
// ADR-0332 后 catalog 收成全仓一份源（packages/i18n-catalog），两壳 .po 是按引用行生成的子集；
// 本探针改看源 catalog 的引用行（相对仓库根，形如 `packages/widgets/src/...`）。
//
// 注：「lingui.config 的 locales 与实有 app catalog 一致」曾是本探针的第二段断言，
// ADR-0094 后已被 packages/i18n-locales 的 catalogs.test.ts（registry ↔ 四套 catalog 双向）
// 完全覆盖——config 的 locales 就是 registry 铺开的——故删除，不再靠正则读源码。
//
// 用法：node scripts/i18n-catalog-coverage.mjs
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const BUCKETS = ["contexts", "packages", "tooling"];
const SOURCE_LOCALE = "en-US";

/** 递归判定一棵源码树是否用了 Lingui macro。 */
function usesLinguiMacro(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "locales") continue;
      if (usesLinguiMacro(full)) return true;
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      const src = readFileSync(full, "utf8");
      if (src.includes("@lingui/react/macro") || src.includes("@lingui/core/macro")) return true;
    }
  }
  return false;
}

/** 遍历 contexts/* + packages/* + tooling/* 的每个包 src 目录。 */
function* packageSources() {
  for (const bucket of BUCKETS) {
    const bucketDir = join(repoRoot, bucket);
    if (!existsSync(bucketDir)) continue;
    for (const pkg of readdirSync(bucketDir).sort()) {
      const srcDir = join(bucketDir, pkg, "src");
      if (!existsSync(srcDir) || !statSync(srcDir).isDirectory()) continue;
      yield { name: `${bucket}/${pkg}`, bucket, pkg, srcDir };
    }
  }
}

// 源 catalog 里每一行 `#:` 引用（形如 `packages/widgets/src/...`）——extract 真跑过
// 哪些源码树，这是唯一不会撒谎的证据。
const sourceCatalog = join(
  repoRoot,
  "packages/i18n-catalog/locales",
  `${SOURCE_LOCALE}/messages.po`,
);
if (!existsSync(sourceCatalog)) {
  console.error(`✗ [i18n-catalog-coverage] 找不到源 catalog：${sourceCatalog}`);
  process.exit(1);
}
const catalogRefs = readFileSync(sourceCatalog, "utf8")
  .split("\n")
  .filter((line) => line.startsWith("#:"))
  .join("\n");

const uncovered = [];
const orphanCatalogs = [];
for (const { name, bucket, pkg, srcDir } of packageSources()) {
  if (existsSync(join(srcDir, "locales"))) orphanCatalogs.push(`${name}/src/locales`);
  if (!usesLinguiMacro(srcDir)) continue;
  // 源 catalog 的 rootDir 是仓库根，引用形如 `<bucket>/<pkg>/src/...`。
  if (!new RegExp(`^#:.* ${bucket}/${pkg}/`, "m").test(catalogRefs)) uncovered.push(name);
}

if (uncovered.length > 0) {
  console.error(
    "✗ [i18n-catalog-coverage] 以下包用了 @lingui macro，但源 catalog 里没有指回它的引用：",
  );
  for (const o of uncovered) console.error(`    - ${o}`);
  console.error("\n  生产构建会把这些文案渲染成裸 hash id（dev 被 fallback 掩盖）。");
  console.error(
    "  修复：确认 packages/i18n-catalog/lingui.config.ts 的 discoverMacroPackageSources 扫到了该桶，再跑 `pnpm i18n:extract`。",
  );
  process.exit(1);
}

if (orphanCatalogs.length > 0) {
  console.error(
    "✗ [i18n-catalog-coverage] 以下包内残留 catalog 目录（ADR-0332 后文案统一归 packages/i18n-catalog）：",
  );
  for (const o of orphanCatalogs) console.error(`    - ${o}`);
  console.error("\n  残留 catalog 不再被 extract 维护，会腐烂成一份没人更新的假译文。");
  console.error(
    "  修复：先 `node apps/web/scripts/i18n-carryover-po.mjs <该目录> packages/i18n-catalog/locales --write` 搬走译文，再删目录。",
  );
  process.exit(1);
}

console.log(
  "✓ [i18n-catalog-coverage] 所有用 i18n 的包在源 catalog 里都有引用（extract 真扫到了）；包内无残留 catalog。",
);
