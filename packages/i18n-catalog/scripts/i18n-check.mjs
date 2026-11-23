#!/usr/bin/env node
// i18n-check.mjs — 本包的 `i18n:check`（ADR-0332 §2）：extract + split 之后，源 catalog 与两壳生成物都必须无变化。
//
// 红的两种成因：
//   - 源 catalog 漂移：有文案没进目录（改了源码没跑 extract）；
//   - 生成物漂移：手改了 apps/web / apps/mobile 下的 `.po`，或改了源 catalog 没跑 split。
//
// 只比对、不落盘：先快照源 catalog 与两壳生成物，跑 extract + split，逐个比对，再把快照写回。
// 主仓多会话共用工作区，红的时候把 extract 结果留在工作区，别的会话一个 `git add` 就会带进无关提交。
// 比对基准是「当前工作区」而非 git index：CI 工作区干净，两者等价。
//
// 用法：pnpm i18n:check（根）或本包目录下 node scripts/i18n-check.mjs
// 修法：pnpm i18n:extract，把源 catalog 与两壳 `.po` 的改动一并提交；改译文只改源 catalog。
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { REPO_ROOT, SHELL_DIRS, SOURCE_DIR, splitAll } from "./i18n-split.mjs";

/** 源 catalog 与两壳生成物的全部 `messages.po`（相对仓库根）。 */
function trackedCatalogs() {
  const files = [];
  for (const dir of [SOURCE_DIR, ...Object.values(SHELL_DIRS)]) {
    const abs = path.join(REPO_ROOT, dir);
    if (!existsSync(abs)) continue;
    for (const locale of readdirSync(abs).sort()) {
      const file = path.join(dir, locale, "messages.po");
      if (existsSync(path.join(REPO_ROOT, file))) files.push(file);
    }
  }
  return files;
}

function main() {
  const catalogs = trackedCatalogs();
  if (catalogs.length === 0) {
    console.error("✗ i18n:check：没找到任何 messages.po");
    process.exit(1);
  }
  const read = (file) => readFileSync(path.join(REPO_ROOT, file), "utf8");
  const snapshot = new Map(catalogs.map((file) => [file, read(file)]));

  let extract;
  let splitError;
  let drifted = [];
  let added = [];
  try {
    extract = spawnSync("pnpm", ["exec", "lingui", "extract", "--config", "lingui.config.ts"], {
      cwd: path.join(REPO_ROOT, "packages/i18n-catalog"),
      stdio: "inherit",
    });
    if (extract.status === 0) {
      try {
        splitAll();
      } catch (error) {
        splitError = error;
      }
      added = trackedCatalogs().filter((file) => !snapshot.has(file));
      drifted = [...catalogs.filter((file) => read(file) !== snapshot.get(file)), ...added];
    }
  } finally {
    // 无论成败都还原：check 不改工作区
    for (const [file, text] of snapshot) writeFileSync(path.join(REPO_ROOT, file), text);
    for (const file of added) unlinkSync(path.join(REPO_ROOT, file));
  }

  if (extract.status !== 0) {
    console.error("✗ i18n:check：lingui extract 失败");
    process.exit(extract.status ?? 1);
  }
  if (splitError) {
    console.error(`✗ i18n:check：i18n:split 失败：${splitError.message}`);
    process.exit(1);
  }
  if (drifted.length > 0) {
    console.error(`✗ i18n:check：extract + split 会改动 ${drifted.length} 个 catalog：`);
    for (const file of drifted) console.error(`  - ${file}`);
    console.error(
      "  修法：跑 `pnpm i18n:extract`，把源 catalog 与两壳 .po 的改动一并提交。" +
        "两壳 .po 是生成物，改译文只改 packages/i18n-catalog/locales。",
    );
    process.exit(1);
  }
  process.stdout.write(`✓ i18n:check：${catalogs.length} 个 catalog 无漂移\n`);
}

main();
