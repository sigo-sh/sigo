#!/usr/bin/env node
/**
 * motion seam 闸（ADR-0022 / ADR-0246）：web 动画库 `motion` 只经 `@sigla/uikit/motion` 一个出口。
 *
 * 为什么不是 ESLint：仓库里 `no-restricted-imports` 有十几个按目录分的块，flat config 里后面的块会整条
 * 覆盖前面的同名规则——写一条全局 motion ban，会在 apps/web、packages/widgets 等自带该规则的目录被静默吞掉。
 * 原来的兜底「motion 只声明在 uikit ⇒ 别处 import 即 extraneous」也在 widgets 自己声明 motion 后失效过
 * （BuySellToggle 直接 import motion/react，lint 全绿）。本闸把两条都钉死：
 *   1. 只有 packages/uikit/package.json 可以声明 `motion`；任何 workspace 都不许声明 `framer-motion`；
 *   2. 源码里只有 packages/uikit/src/motion/** 可以 import `motion` / `motion/*` / `framer-motion`。
 *
 * 用法：node scripts/arch-motion-seam.mjs
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const WORKSPACE_GROUPS = ["apps", "contexts", "packages", "tooling"];
const SEAM_PACKAGE = "packages/uikit";
const SEAM_DIR = "packages/uikit/src/motion/";
const DEP_FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  ".turbo",
  ".cache",
  ".expo",
  "ios",
  "android",
]);
const SOURCE_EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/;
const IMPORT_RE =
  /(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)["'](motion(?:\/[^"']*)?|framer-motion(?:\/[^"']*)?)["']/g;

const violations = [];

function workspaces() {
  const out = [];
  for (const group of WORKSPACE_GROUPS) {
    const groupDir = path.join(REPO_ROOT, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const rel = `${group}/${entry.name}`;
      if (existsSync(path.join(REPO_ROOT, rel, "package.json"))) out.push(rel);
    }
  }
  return out;
}

function checkManifests(rels) {
  for (const rel of [".", ...rels]) {
    const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, rel, "package.json"), "utf8"));
    for (const field of DEP_FIELDS) {
      const deps = manifest[field] ?? {};
      if ("framer-motion" in deps) {
        violations.push(
          `${rel}/package.json ${field} 声明了 framer-motion——包名已是 motion，且只许 uikit 声明`,
        );
      }
      if ("motion" in deps && rel !== SEAM_PACKAGE) {
        violations.push(
          `${rel}/package.json ${field} 声明了 motion——只许 ${SEAM_PACKAGE} 声明，改用 @sigla/uikit/motion`,
        );
      }
    }
  }
}

function* sourceFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* sourceFiles(full);
    else if (SOURCE_EXT.test(entry.name)) yield full;
  }
}

function checkImports(rels) {
  for (const rel of rels) {
    for (const file of sourceFiles(path.join(REPO_ROOT, rel))) {
      const relFile = path.relative(REPO_ROOT, file).split(path.sep).join("/");
      if (relFile.startsWith(SEAM_DIR)) continue;
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(IMPORT_RE)) {
        const line = text.slice(0, match.index).split("\n").length;
        violations.push(
          `${relFile}:${line} 直接 import "${match[1]}"——改从 @sigla/uikit/motion 取`,
        );
      }
    }
  }
}

const rels = workspaces();
checkManifests(rels);
checkImports(rels);

if (violations.length > 0) {
  console.error(`✗ motion seam（ADR-0022 / ADR-0246）${violations.length} 处违规：`);
  for (const v of violations) console.error(`  - ${v}`);
  console.error(
    "修法：删掉该包的 motion 依赖，从 @sigla/uikit/motion 取 m / AnimatePresence / motion token。",
  );
  process.exit(1);
}
process.stdout.write(
  `✓ motion seam：${rels.length} 个 workspace，motion 只在 ${SEAM_PACKAGE} 声明、只经 ${SEAM_DIR} 引入\n`,
);
