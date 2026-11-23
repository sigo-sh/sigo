#!/usr/bin/env node
// Vendor integrity 校验：每次 build 前跑（apps/web 的 prebuild 钩子），CI 也跑一次。
//
// 校验：
//   1. vendor/<version>/charting_library.esm.js 中硬编码引用的 bundles/<hash>.js|css
//      文件必须全部存在于对应 vendor/<version>/bundles/ 目录下。
//   2. vendor/<version>/package.json 的 description 字段必须严格等于已知 vendor build 字符串。
//
// 任一失败非零退出。
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const VENDOR_ROOT = resolve(here, "../vendor");

/**
 * 已知 vendor build 的 description 字符串。升级 vendor 时同步更新本表。
 * 这串字符串等于把"线上跑的 TV vendor 是哪个 build"钉死，任何篡改 / 错误升级都会让此校验 fail。
 */
const EXPECTED_DESCRIPTIONS = {
  v27: "CL v27.004 (internal id 1ca8700b @ 2024-04-17T14:32:06.723Z)",
};

const BUNDLE_PATTERN = /bundles\/[A-Za-z0-9_.-]+\.(?:js|css)/g;

// vendor shell 在 iframe 模板里把 __LANG__ 当占位符，运行时替换成实际 locale（zh/en/...）。
// 校验时用一个真实存在的 locale（en 是 TV 必带）做替换即可。
const LANG_PLACEHOLDER = "__LANG__";
const LANG_CANARY = "en";

function verifyVersion(version) {
  const root = resolve(VENDOR_ROOT, version);
  if (!existsSync(root)) {
    throw new Error(`[${version}] vendor directory missing at ${root}`);
  }

  const pkgPath = resolve(root, "package.json");
  if (!existsSync(pkgPath)) {
    throw new Error(`[${version}] vendor package.json missing at ${pkgPath}`);
  }
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const expected = EXPECTED_DESCRIPTIONS[version];
  if (pkg.description !== expected) {
    throw new Error(
      `[${version}] package.json description mismatch:\n  got:  ${pkg.description}\n  want: ${expected}`,
    );
  }

  const shellPath = resolve(root, "charting_library.esm.js");
  if (!existsSync(shellPath)) {
    throw new Error(`[${version}] shell missing at ${shellPath}`);
  }
  const shell = readFileSync(shellPath, "utf8");
  const refs = [...new Set(shell.match(BUNDLE_PATTERN) ?? [])];
  if (refs.length === 0) {
    throw new Error(`[${version}] no bundle references parsed from shell — pattern stale?`);
  }

  const missing = refs.filter((ref) => {
    const resolved = ref.includes(LANG_PLACEHOLDER)
      ? ref.replaceAll(LANG_PLACEHOLDER, LANG_CANARY)
      : ref;
    return !existsSync(resolve(root, resolved));
  });
  if (missing.length > 0) {
    throw new Error(
      `[${version}] shell references files missing from bundles/:\n  - ${missing.join("\n  - ")}`,
    );
  }

  console.log(
    `[${version}] OK — ${refs.length} bundle references verified, description matches expected build`,
  );
}

function main() {
  try {
    for (const version of Object.keys(EXPECTED_DESCRIPTIONS)) {
      verifyVersion(version);
    }
    console.log("\nvendor integrity: all checks passed");
  } catch (err) {
    console.error("\nvendor integrity check FAILED:\n");
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}

main();
