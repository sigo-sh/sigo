#!/usr/bin/env node
// toolchain-single-version.mjs — Workers 工具链单版本闸（SIGLA-2509）。
//
// 背景：`wrangler` 曾按包各钉各的（bot / strategy 4.148，server / web / ops ^4.101 锁 4.105）。hoisted 布局下
// 根 `node_modules/.bin/wrangler` 只有一份，dev 脚本调到的版本与包自己声明的不是同一个：bot 的
// `compatibility_date` 超出旧 workerd 支持范围起不来；两个 workerd 混写同一份本地 state 撞 `_cf_ALARM` schema。
// 判据：下列包在每个 workspace 包里只许写 `catalog:`，版本只在 pnpm-workspace.yaml 的 `catalog` 定义一处。
//
// 用法：node scripts/toolchain-single-version.mjs [--self-test]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** 必须全仓单版本的工具链包：dev 运行时（workerd）、部署 CLI、Workers 测试池。 */
export const SINGLE_VERSION_PACKAGES = ["wrangler", "@cloudflare/vitest-pool-workers"];

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

/**
 * @param {{ catalog: Record<string, string>, manifests: { path: string, json: Record<string, unknown> }[] }} input
 * @returns {string[]} 违规描述；空 = 绿
 */
export function findViolations({ catalog, manifests }) {
  const violations = [];
  for (const name of SINGLE_VERSION_PACKAGES) {
    const used = manifests.some(({ json }) =>
      DEPENDENCY_FIELDS.some((field) => json[field]?.[name] !== undefined),
    );
    if (used && catalog[name] === undefined) {
      violations.push(`pnpm-workspace.yaml 的 catalog 缺 ${name}（版本只在那里定义一处）`);
    }
    for (const { path, json } of manifests) {
      for (const field of DEPENDENCY_FIELDS) {
        const specifier = json[field]?.[name];
        if (specifier !== undefined && specifier !== "catalog:") {
          violations.push(`${path} ${field}.${name} = "${specifier}"，应为 "catalog:"`);
        }
      }
    }
  }
  return violations;
}

/** 只解析顶层 `catalog:` 块的 `name: version` 行（不引 YAML 依赖：闸要在装依赖前也能跑）。 */
export function parseCatalog(workspaceYaml) {
  const catalog = {};
  let inside = false;
  for (const line of workspaceYaml.split("\n")) {
    if (/^catalog:\s*$/.test(line)) {
      inside = true;
      continue;
    }
    if (!inside) continue;
    if (/^\S/.test(line)) break;
    const match = line.match(/^\s+(["']?)([^"':\s]+)\1:\s*["']?([^"'\s#]+)["']?/);
    if (match) catalog[match[2]] = match[3];
  }
  return catalog;
}

function workspaceManifests() {
  const manifests = [
    { path: "package.json", json: JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) },
  ];
  for (const bucket of ["apps", "contexts", "packages", "tooling"]) {
    for (const entry of readdirSync(join(ROOT, bucket), { withFileTypes: true })) {
      const file = join(bucket, entry.name, "package.json");
      if (entry.isDirectory() && existsSync(join(ROOT, file))) {
        manifests.push({ path: file, json: JSON.parse(readFileSync(join(ROOT, file), "utf8")) });
      }
    }
  }
  return manifests;
}

function selfTest() {
  const cases = [
    {
      name: "全用 catalog: + catalog 有定义 = 绿",
      input: {
        catalog: { wrangler: "4.148.0" },
        manifests: [
          { path: "apps/a/package.json", json: { devDependencies: { wrangler: "catalog:" } } },
        ],
      },
      expected: 0,
    },
    {
      name: "包里直写版本 = 红",
      input: {
        catalog: { wrangler: "4.148.0" },
        manifests: [
          { path: "apps/a/package.json", json: { devDependencies: { wrangler: "^4.101.0" } } },
        ],
      },
      expected: 1,
    },
    {
      name: "catalog 缺定义 = 红",
      input: {
        catalog: {},
        manifests: [
          { path: "apps/a/package.json", json: { devDependencies: { wrangler: "catalog:" } } },
        ],
      },
      expected: 1,
    },
    {
      name: "没人用 = 绿",
      input: { catalog: {}, manifests: [{ path: "apps/a/package.json", json: {} }] },
      expected: 0,
    },
  ];
  let failed = 0;
  for (const { name, input, expected } of cases) {
    const actual = findViolations(input).length;
    if (actual !== expected) {
      failed += 1;
      process.stderr.write(`✗ ${name}：期望 ${expected} 条违规，实得 ${actual}\n`);
    }
  }
  const parsed = parseCatalog(
    'node-linker: hoisted\n\ncatalog:\n  wrangler: 4.148.0\n  "@cloudflare/vitest-pool-workers": ^0.18.8\nother: x\n',
  );
  if (parsed.wrangler !== "4.148.0" || parsed["@cloudflare/vitest-pool-workers"] !== "^0.18.8") {
    failed += 1;
    process.stderr.write(`✗ parseCatalog 解析错：${JSON.stringify(parsed)}\n`);
  }
  if (failed > 0) process.exit(1);
  process.stdout.write("✓ toolchain-single-version self-test 全绿\n");
}

if (process.argv.includes("--self-test")) {
  selfTest();
} else {
  const violations = findViolations({
    catalog: parseCatalog(readFileSync(join(ROOT, "pnpm-workspace.yaml"), "utf8")),
    manifests: workspaceManifests(),
  });
  if (violations.length > 0) {
    process.stderr.write(
      `✗ Workers 工具链必须全仓单版本（${SINGLE_VERSION_PACKAGES.join(" / ")}）：\n` +
        violations.map((line) => `  - ${line}`).join("\n") +
        '\n修法：包里写 "catalog:"，版本只改 pnpm-workspace.yaml 的 catalog（SIGLA-2509）。\n',
    );
    process.exit(1);
  }
  process.stdout.write("✓ Workers 工具链单版本\n");
}
