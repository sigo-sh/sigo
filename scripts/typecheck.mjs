#!/usr/bin/env node
// typecheck.mjs —— TypeScript / ESLint 覆盖面的秒级审计（ADR-0111、ADR-0308 §3，SIGLA-2502）。
//
// 类型检查与 lint 本身由各 workspace 的 `check-types` / `lint` task 执行、turbo 调度并按包缓存
// （`pnpm typecheck` = 本审计 + `turbo run check-types`；`pnpm lint:repo` = `turbo run lint`）。
// 按包跑的风险是「有文件不归任何 task」：本脚本断言两件事，任一不满足即红——
//   1. 覆盖审计：四桶下每个 TypeScript 源文件都被某个 workspace tsconfig 覆盖；
//   2. task 一致性：每个 tsconfig 所在 workspace 的 `check-types` 走 workspace-check-types.mjs
//      （它跑该包的全部 tsconfig：生产 / test / stories / e2e …）；每个可 lint 文件所在 workspace 的
//      `lint` 走 workspace-lint.mjs，且 lint 不写盘（CI 不得 --fix / prettier --write）。
//
// 用法：node scripts/typecheck.mjs（审计，秒级，进 CI gates）· --self-test（算法红绿环）
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKSPACE_BUCKETS = ["apps", "contexts", "packages", "tooling"];
// 只跳生成物目录：`.cache` / `ds-bundle` 是 design-sync 本地产物（uikit .gitignore 已列），
// 里面的 previews .tsx / .d.ts 不属任何 tsconfig，纳入覆盖审计只会把首推卡死。
const SKIPPED_DIRECTORIES = new Set([
  ".cache",
  ".expo",
  ".turbo",
  ".wrangler",
  "build",
  "coverage",
  "dist",
  "dist-desktop",
  "dist-desktop-build",
  "ds-bundle",
  "node_modules",
  "storybook-static",
]);
const SOURCE_EXTENSION = /(?:\.d)?\.(?:cts|mts|ts|tsx)$/;
// 与 workspace-lint.mjs 的 glob 同一组扩展名。
const LINT_EXTENSION = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/;
const PROJECT_CONFIG = /^tsconfig(?:\.test|\.stories)?\.json$/;
export const CHECK_TYPES_RUNNER = "scripts/workspace-check-types.mjs";
export const LINT_RUNNER = "scripts/workspace-lint.mjs";
// lint 只读：拦 eslint --fix 与 prettier --write / --w 这类写盘形状。
const WRITES_TO_DISK = /(?:^|\s)--(?:fix|write|w)(?:\s|$|=)/;

function walk(directory, accept, files = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && SKIPPED_DIRECTORIES.has(entry.name)) continue;
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(absolutePath, accept, files);
    else if (entry.isFile() && accept(absolutePath)) files.push(absolutePath);
  }
  return files;
}

function repoPath(absolutePath) {
  return path.relative(ROOT, absolutePath).split(path.sep).join("/");
}

export function findUncoveredFiles(sourceFiles, coveredFiles) {
  const covered = new Set(coveredFiles);
  return sourceFiles.filter((file) => !covered.has(file)).sort();
}

/**
 * 纯函数：tsconfig 与可 lint 文件是否都落在「turbo 会跑的那个 task」里。返回问题清单（空 = 绿）。
 * @param {{ workspaces: Array<{dir: string, scripts: Record<string, string>}>, projects: string[], lintFiles: string[] }} repo
 *   路径一律仓库相对、正斜杠。
 */
export function auditWorkspaceTasks({ workspaces, projects, lintFiles }) {
  const problems = [];
  const owner = (file) => workspaces.find((w) => file.startsWith(`${w.dir}/`));
  const groupByOwner = (files, kind) => {
    const byWorkspace = new Map();
    for (const file of files) {
      const w = owner(file);
      if (w === undefined) {
        problems.push(`${file}：不属于任何 workspace，${kind} 不会被 turbo 调度`);
        continue;
      }
      byWorkspace.set(w, [...(byWorkspace.get(w) ?? []), file]);
    }
    return byWorkspace;
  };

  for (const [w, files] of groupByOwner(projects, "check-types")) {
    if (!(w.scripts["check-types"] ?? "").includes(CHECK_TYPES_RUNNER)) {
      const names = files.map((f) => f.slice(w.dir.length + 1)).join(", ");
      problems.push(
        `${w.dir}：有 tsconfig（${names}），但 check-types 不走 ${CHECK_TYPES_RUNNER}，不保证全部被检查`,
      );
    }
  }
  for (const [w, files] of groupByOwner(lintFiles, "lint")) {
    if (!(w.scripts.lint ?? "").includes(LINT_RUNNER)) {
      problems.push(`${w.dir}：有 ${files.length} 个可 lint 文件，但 lint 不走 ${LINT_RUNNER}`);
    }
  }
  for (const w of workspaces) {
    if (WRITES_TO_DISK.test(w.scripts.lint ?? "")) {
      problems.push(
        `${w.dir}：lint 写盘（--fix / --write），CI 与缓存命中下结论不可信：${w.scripts.lint}`,
      );
    }
  }
  return problems;
}

/** 一个 workspace 目录内的全部 tsconfig 项目（含 e2e/、webview-src/ 等子目录），绝对路径、排序。 */
export function discoverPackageProjects(packageDirectory) {
  return walk(packageDirectory, (file) => PROJECT_CONFIG.test(path.basename(file))).sort();
}

function discoverProjects() {
  return WORKSPACE_BUCKETS.flatMap((bucket) =>
    walk(path.join(ROOT, bucket), (file) => {
      if (!PROJECT_CONFIG.test(path.basename(file))) return false;
      return !repoPath(file).startsWith("tooling/typescript-config/");
    }),
  ).sort();
}

function discoverWorkspaces() {
  return WORKSPACE_BUCKETS.flatMap((bucket) =>
    fs
      .readdirSync(path.join(ROOT, bucket), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${bucket}/${entry.name}`)
      .filter((dir) => fs.existsSync(path.join(ROOT, dir, "package.json")))
      .map((dir) => {
        const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, dir, "package.json"), "utf8"));
        return { dir, scripts: manifest.scripts ?? {} };
      }),
  );
}

function parseProject(configPath) {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
      },
    },
  );
  if (parsed === undefined) throw new Error(`无法解析 ${repoPath(configPath)}`);
  if (parsed.errors.length > 0) {
    throw new Error(
      ts.formatDiagnostics(parsed.errors, {
        getCanonicalFileName: (file) => file,
        getCurrentDirectory: () => ROOT,
        getNewLine: () => "\n",
      }),
    );
  }
  return parsed;
}

function auditCoverage(projects) {
  const sources = WORKSPACE_BUCKETS.flatMap((bucket) =>
    walk(path.join(ROOT, bucket), (file) => SOURCE_EXTENSION.test(file)),
  ).map((file) => path.resolve(file));
  const covered = projects.flatMap((config) =>
    parseProject(config).fileNames.map((file) => path.resolve(file)),
  );
  const uncovered = findUncoveredFiles(sources, covered);
  if (uncovered.length > 0) {
    throw new Error(
      `以下 TypeScript 源文件未被任何 workspace tsconfig 覆盖：\n${uncovered
        .map((file) => `- ${repoPath(file)}`)
        .join("\n")}`,
    );
  }
  process.stdout.write(
    `✓ typecheck 覆盖审计：${sources.length} 个源文件 / ${projects.length} 个项目，零漏检\n`,
  );
}

function auditTasks(projects) {
  const lintFiles = WORKSPACE_BUCKETS.flatMap((bucket) =>
    walk(path.join(ROOT, bucket), (file) => LINT_EXTENSION.test(file)),
  ).map(repoPath);
  const workspaces = discoverWorkspaces();
  const problems = auditWorkspaceTasks({ workspaces, projects: projects.map(repoPath), lintFiles });
  if (problems.length > 0) {
    throw new Error(
      `以下文件不归任何走 runner 的 turbo task（按包调度会漏检）：\n${problems
        .map((p) => `- ${p}`)
        .join("\n")}\n修法：package.json 的 check-types 用 \`node ../../${CHECK_TYPES_RUNNER}\`、` +
        `lint 用 \`node ../../${LINT_RUNNER}\`。`,
    );
  }
  process.stdout.write(
    `✓ workspace task 一致性：${workspaces.length} 个 workspace，${projects.length} 个 tsconfig / ` +
      `${lintFiles.length} 个可 lint 文件均归属走 runner 的 task\n`,
  );
}

function runSelfTest() {
  const uncovered = findUncoveredFiles(["a.ts", "b.ts"], ["a.ts"]);
  const complete = findUncoveredFiles(["a.ts"], ["a.ts", "test.ts"]);
  const duplicate = findUncoveredFiles(["a.ts"], ["a.ts", "a.ts"]);
  if (JSON.stringify(uncovered) !== '["b.ts"]' || complete.length !== 0 || duplicate.length !== 0) {
    throw new Error("typecheck 覆盖审计自测失败");
  }
  process.stdout.write("✓ typecheck 覆盖审计自测：漏检 / 完整 / 重叠覆盖均符合预期\n");

  // workspace task 一致性：tsconfig / 可 lint 文件都必须落到「由 turbo 跑的那个 task」里。
  const CT = "node ../../scripts/workspace-check-types.mjs";
  const LINT = "node ../../scripts/workspace-lint.mjs";
  const web = (scripts) => ({ dir: "apps/web", scripts });
  const kit = (scripts) => ({ dir: "packages/kit", scripts });
  const clean = () => ({
    workspaces: [web({ "check-types": CT, lint: LINT }), kit({ "check-types": CT, lint: LINT })],
    projects: [
      "apps/web/tsconfig.json",
      "apps/web/e2e/tsconfig.json",
      "packages/kit/tsconfig.json",
    ],
    lintFiles: ["apps/web/src/a.tsx", "apps/web/e2e/b.ts", "packages/kit/src/c.ts"],
  });
  const withWorkspaces = (...workspaces) => ({ ...clean(), workspaces });
  const cases = [
    ["干净仓库 → 绿", clean(), null],
    [
      "tsconfig 所在包的 check-types 不走 runner（如只跑主 tsconfig）→ 红",
      withWorkspaces(web({ "check-types": "tsc -b", lint: LINT }), clean().workspaces[1]),
      "apps/web",
    ],
    [
      "包有 tsconfig 却没有 check-types → 红",
      withWorkspaces(clean().workspaces[0], kit({ lint: LINT })),
      "packages/kit",
    ],
    [
      "tsconfig 不属于任何 workspace → 红",
      { ...clean(), projects: [...clean().projects, "packages/orphan/tsconfig.json"] },
      "packages/orphan/tsconfig.json",
    ],
    [
      "包有可 lint 文件却没有走 runner 的 lint → 红",
      withWorkspaces(clean().workspaces[0], kit({ "check-types": CT })),
      "packages/kit",
    ],
    [
      "可 lint 文件不属于任何 workspace → 红",
      { ...clean(), lintFiles: [...clean().lintFiles, "tooling/loose/x.mjs"] },
      "tooling/loose/x.mjs",
    ],
    [
      "lint 写盘（--fix）→ 红",
      withWorkspaces(web({ "check-types": CT, lint: `${LINT} --fix` }), clean().workspaces[1]),
      "--fix",
    ],
    [
      "lint 前置 prettier --w 写盘 → 红",
      withWorkspaces(
        web({ "check-types": CT, lint: `prettier ./src --w && ${LINT}` }),
        clean().workspaces[1],
      ),
      "写盘",
    ],
  ];
  for (const [label, input, mustMention] of cases) {
    const problems = auditWorkspaceTasks(input);
    const ok =
      mustMention === null
        ? problems.length === 0
        : problems.some((problem) => problem.includes(mustMention));
    if (!ok) {
      throw new Error(
        `workspace task 一致性自测失败：${label}\n  实得：${problems.join("; ") || "（无问题）"}`,
      );
    }
  }
  process.stdout.write(
    `✓ workspace task 一致性自测：${cases.length} 例（1 绿 / ${cases.length - 1} 红）符合预期\n`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--self-test")) {
    runSelfTest();
  } else {
    const projects = discoverProjects();
    auditCoverage(projects);
    auditTasks(projects);
  }
}
