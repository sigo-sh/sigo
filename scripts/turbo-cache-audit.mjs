#!/usr/bin/env node
// turbo-cache-audit.mjs — turbo 缓存键审计（ADR-0308 §3，SIGLA-2501）。
//
// 远程缓存命中 = 回放上次的日志与退出码、不再执行；缓存键漏掉一个影响结果的输入，命中就是假绿。
// 本闸读 `turbo run <task> --dry=json` 的真实任务图，对每个包的该 task 断言：
//   1. 包目录里每个被 git 跟踪的文件都在 inputs 里（嵌套子包的文件归子包）；
//   2. 包依赖的每个 workspace 包（传递闭包）都经 task 依赖链进入哈希——本仓各包直接导出 TS 源码、
//      没有 build 产物，turbo 默认不把上游源码算进下游的键，靠 `^transit` 空任务链入（turbo 文档
//      「Transit Nodes」）。
//   3. test 另审仓库根层被跟踪的非文档文件（SIG-95）：要么在 `$TURBO_ROOT$/...` inputs 里，要么在
//      ROOT_FILE_EXCLUSIONS 里登记理由。根文件不在任何包目录，`$TURBO_DEFAULT$` 罩不到。
// gitignore 的本地文件（.env.local / .dev.vars）不在 git 里，不在此审，由 turbo.json 显式列入 inputs。
// 例外：DOC_ONLY_BASENAMES 登记的说明文档被 turbo.json 有意排出 inputs（只改文档不让下游测试全量重跑），
// 漏出 inputs 不算问题；某个包的产物真读这些文件时，该包 turbo.json 覆盖 inputs 把它放回（如 tooling/design-system）。
//
// 用法：node scripts/turbo-cache-audit.mjs [task=test]
// 自测：node scripts/turbo-cache-audit-fixtures.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// 说明文档文件名：turbo.json 的 test / lint / check-types / transit inputs 用 `!**/<名>` 排除，须与之同步。
export const DOC_ONLY_BASENAMES = new Set([
  "README.md",
  "CONTEXT.md",
  "AGENTS.md",
  "CLAUDE.md",
  "FINDINGS.md",
]);

// 仓库根层被跟踪的非文档文件：要么进 test 的 `$TURBO_ROOT$/...` inputs，要么登记在这里并写清理由。
// 根文件不在任何包目录里，`$TURBO_DEFAULT$` 罩不到；新增根文件未归类时审计红，逼人想清楚它影不影响测试。
export const ROOT_FILE_EXCLUSIONS = {
  ".commitlintrc.js": "commit-msg 钩子（commitlint）配置，测试不读",
  ".gitattributes": "git 检出 / 合并属性，测试不读",
  ".gitignore": "只影响未跟踪文件，不进缓存键",
  ".linear.toml": "Linear CLI 配置，测试不读",
  ".mcp.json": "MCP 客户端配置，测试不读",
  ".nvmrc": "已在 turbo.json 的 globalDependencies，全部 task 键自动含",
  ".prettierignore": "prettier 忽略清单，测试不读",
  ".watchmanconfig": "metro / watchman 文件监听配置，测试不读",
  "doctor.config.ts": "react-doctor 配置（独立 job），测试不读",
  "eslint.config.mjs": "lint task 的 inputs 已含，测试不读",
  "i18n-english-source-baseline.json": "scripts/i18n-english-source.mjs 的基线（gates），测试不读",
  "lint-staged.config.mjs": "pre-commit lint-staged 配置，测试不读",
  "opencode.json": "agent 工具配置，测试不读",
  "prettier.config.mjs": "prettier 配置，测试不读",
  "release.targets.json":
    "发布目标清单（ADR-0318）：只被 scripts/release 的 --self-test（fixtures job）与发布 workflow 读，包测试不读",
  "renovate.json5": "Renovate GitHub App 的依赖更新配置（ADR-0333 §7），只被 Renovate 读，测试不读",
  "turbo.json": "任务定义由 turbo 解析后进哈希（改文件本身不失效缓存），无需重复声明",
};

/**
 * 纯函数：每个 test task 的 inputs 都要罩住根层被跟踪的非文档文件（或该文件登记在排除表）。
 * 包内 turbo.json 覆盖 task 的 inputs 时，数组不继承根配置——这里逐 task 审，能抓到覆盖时漏掉根文件。
 * @param {{ tasks: Array<{taskId:string, directory:string, inputs:Record<string,string>}>, rootFiles: string[], exclusions?: Record<string,string> }} repo
 * @returns {string[]} 问题清单（空 = 绿）
 */
export function auditRootFileInputs({ tasks, rootFiles, exclusions = ROOT_FILE_EXCLUSIONS }) {
  const relevant = rootFiles.filter(
    (f) => path.extname(f) !== ".md" && !DOC_ONLY_BASENAMES.has(f) && !Object.hasOwn(exclusions, f),
  );
  const toPosix = (p) => p.split(path.sep).join("/");
  const problems = [];
  // 按文件聚合：一个未归类根文件会让所有包都红，逐包报会把输出淹没。
  for (const file of relevant) {
    const missing = tasks
      .filter((t) => !(toPosix(path.relative(t.directory, file)) in t.inputs))
      .map((t) => t.taskId);
    if (missing.length > 0) {
      problems.push(
        `根文件 ${file} 不在以下 test task 的 inputs（改了不失效该包 test 缓存）：${missing.join(", ")}`,
      );
    }
  }
  return problems;
}

/**
 * 纯函数：给定 dry-run 任务、git 跟踪文件、workspace 依赖与目录，返回问题清单（空 = 绿）。
 * @param {{ tasks: Array<{taskId:string, task:string, package:string, directory:string, inputs:Record<string,string>, dependencies:string[]}>,
 *   trackedFiles: string[], workspaceDeps: Record<string,string[]>, workspaceDirs: Record<string,string>, task: string }} repo
 */
export function auditCacheKeys({ tasks, trackedFiles, workspaceDeps, workspaceDirs, task }) {
  const problems = [];
  // 包没有该 script 时 dry-run 标 <NONEXISTENT>：不执行、不缓存，不审
  const targets = tasks.filter((t) => t.task === task && t.command !== "<NONEXISTENT>");
  if (targets.length === 0) {
    return [`dry-run 里没有任何 ${task} task——任务图解析错位，不许静默放行`];
  }
  const byId = new Map(tasks.map((t) => [t.taskId, t]));
  const dirs = Object.values(workspaceDirs);

  /** task 依赖链能到达的全部包（传递）。 */
  function reachedPackages(t) {
    const seen = new Set();
    const stack = [...t.dependencies];
    const pkgs = new Set();
    while (stack.length > 0) {
      const id = stack.pop();
      if (seen.has(id)) continue;
      seen.add(id);
      const dep = byId.get(id);
      pkgs.add(dep ? dep.package : id.slice(0, id.lastIndexOf("#")));
      if (dep) stack.push(...dep.dependencies);
    }
    return pkgs;
  }

  /** 包依赖的 workspace 包（传递闭包）。 */
  function requiredPackages(pkg) {
    const out = new Set();
    const stack = [...(workspaceDeps[pkg] ?? [])];
    while (stack.length > 0) {
      const p = stack.pop();
      if (out.has(p)) continue;
      out.add(p);
      stack.push(...(workspaceDeps[p] ?? []));
    }
    return out;
  }

  for (const t of targets) {
    const prefix = `${t.directory}/`;
    const nested = dirs
      .filter((d) => d !== t.directory && d.startsWith(prefix))
      .map((d) => `${d}/`);
    const missing = trackedFiles
      .filter((f) => f.startsWith(prefix) && !nested.some((n) => f.startsWith(n)))
      .map((f) => f.slice(prefix.length))
      .filter((rel) => !(rel in t.inputs) && !DOC_ONLY_BASENAMES.has(path.basename(rel)));
    if (missing.length > 0) {
      const shown = missing.slice(0, 10).join(", ");
      const more = missing.length > 10 ? ` 等 ${missing.length} 个` : "";
      problems.push(`${t.taskId}：git 跟踪文件不在 inputs（改了不失效缓存）：${shown}${more}`);
    }
    // 运行产物进键 = 每跑一次键就变，缓存永不命中（turbo 的显式 glob 不按 .gitignore 过滤）。
    const volatile = Object.keys(t.inputs).filter((f) => /(^|\/)(\.turbo|node_modules)\//.test(f));
    if (volatile.length > 0) {
      problems.push(
        `${t.taskId}：inputs 罩进了运行产物（每跑一次键就变，缓存永不命中）：${volatile.slice(0, 5).join(", ")}`,
      );
    }
    const reached = reachedPackages(t);
    const unlinked = [...requiredPackages(t.package)].filter((p) => !reached.has(p)).sort();
    if (unlinked.length > 0) {
      problems.push(
        `${t.taskId}：上游 workspace 包没经依赖链进缓存键（上游源码改了仍命中）：${unlinked.join(", ")}`,
      );
    }
  }
  return problems;
}

// ── CLI：喂真实仓库 ──────────────────────────────────────────────────────
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** pnpm-workspace.yaml 的 `- "<dir>/*"` 形状 → { 包名: 目录 } 与 { 包名: workspace 依赖 }。 */
function readWorkspaces() {
  const yaml = readFileSync(path.join(ROOT, "pnpm-workspace.yaml"), "utf8");
  const globs = [...yaml.matchAll(/^\s*-\s*["']?([\w-]+)\/\*["']?\s*$/gm)].map((m) => m[1]);
  const manifests = {};
  for (const g of globs) {
    for (const name of readdirSync(path.join(ROOT, g))) {
      const pj = path.join(ROOT, g, name, "package.json");
      if (existsSync(pj)) manifests[`${g}/${name}`] = JSON.parse(readFileSync(pj, "utf8"));
    }
  }
  const names = new Set(Object.values(manifests).map((m) => m.name));
  const workspaceDirs = {};
  const workspaceDeps = {};
  for (const [dir, m] of Object.entries(manifests)) {
    workspaceDirs[m.name] = dir;
    const all = {
      ...m.dependencies,
      ...m.devDependencies,
      ...m.peerDependencies,
      ...m.optionalDependencies,
    };
    workspaceDeps[m.name] = Object.keys(all).filter((d) => names.has(d) && d !== m.name);
  }
  return { workspaceDirs, workspaceDeps };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const task = process.argv[2] ?? "test";
  const dry = JSON.parse(
    execFileSync(path.join(ROOT, "node_modules/.bin/turbo"), ["run", task, "--dry=json"], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    }),
  );
  const trackedFiles = execFileSync("git", ["ls-files", "-z"], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  })
    .split("\0")
    .filter(Boolean);
  const problems = auditCacheKeys({ tasks: dry.tasks, trackedFiles, ...readWorkspaces(), task });
  if (task === "test") {
    const testTasks = dry.tasks.filter((t) => t.task === task && t.command !== "<NONEXISTENT>");
    const rootFiles = trackedFiles.filter((f) => !f.includes("/"));
    problems.push(...auditRootFileInputs({ tasks: testTasks, rootFiles }));
  }
  const count = dry.tasks.filter((t) => t.task === task && t.command !== "<NONEXISTENT>").length;
  if (problems.length > 0) {
    console.error(`✗ turbo 缓存键审计（${task}）：${problems.length} 处会让缓存命中变假绿`);
    for (const p of problems) console.error(`  - ${p}`);
    console.error(
      "修法：task inputs 用 $TURBO_DEFAULT$（+ 本地 .env* 等 gitignore 输入），dependsOn 含 ^transit；" +
        "根文件要么加进 test 的 $TURBO_ROOT$ inputs，要么在 scripts/turbo-cache-audit.mjs 的 ROOT_FILE_EXCLUSIONS 登记理由。见 docs/agents/ci-runner.md「turbo 远程缓存」。",
    );
    process.exit(1);
  }
  console.log(`✓ turbo 缓存键审计（${task}）：${count} 个包的 inputs 与上游依赖链完整`);
}
