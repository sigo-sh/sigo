#!/usr/bin/env node
// turbo-cache-audit-fixtures.mjs — turbo 缓存键审计的**捕获率红绿环**（ADR-0308 §3，SIGLA-2501）。
//
// 远程缓存命中 = 直接回放上次的日志与退出码，不再执行。缓存键漏掉一个会影响结果的文件，
// 命中就是假绿。本环用 `turbo run test --dry=json` 的真实形状喂样本，断言三类漏洞都必须红：
//   1. 包内被 git 跟踪的文件没进 task 的 inputs（改了它不失效缓存）；
//   2. 包依赖的 workspace 包没经 task 依赖链进入哈希（上游源码改了，下游测试仍命中）；
//   3. 根层被跟踪的非文档文件没进 test 的 $TURBO_ROOT$ inputs 也没登记排除理由（SIG-95）。
// 用法：node scripts/turbo-cache-audit-fixtures.mjs
import { auditCacheKeys, auditRootFileInputs } from "./turbo-cache-audit.mjs";

const failures = [];
const checks = [];

function record(label, ok, detail) {
  checks.push({ label, ok });
  if (!ok) failures.push(`${label} — ${detail}`);
}

/** dry=json 里 task 的真实形状（只取审计用到的字段）。 */
const task = (pkg, dir, inputs, dependencies = []) => ({
  taskId: `${pkg}#test`,
  task: "test",
  package: pkg,
  directory: dir,
  inputs: Object.fromEntries(inputs.map((f) => [f, "h"])),
  dependencies,
});

/** 一个干净的两包仓库：app 依赖 kit；kit 内嵌一个子包目录 kit/fixture-pkg 不归 kit 管。 */
function cleanRepo() {
  return {
    tasks: [
      task("@x/kit", "packages/kit", ["package.json", "src/a.ts", "src/a.test.ts"], []),
      task(
        "@x/app",
        "apps/app",
        ["package.json", "src/b.ts", "vitest.config.mjs"],
        ["@x/kit#transit"],
      ),
      { ...task("@x/kit", "packages/kit", [], []), taskId: "@x/kit#transit", task: "transit" },
    ],
    trackedFiles: [
      "packages/kit/package.json",
      "packages/kit/src/a.ts",
      "packages/kit/src/a.test.ts",
      "apps/app/package.json",
      "apps/app/src/b.ts",
      "apps/app/vitest.config.mjs",
      "README.md",
    ],
    workspaceDeps: { "@x/app": ["@x/kit"], "@x/kit": [] },
    workspaceDirs: { "@x/app": "apps/app", "@x/kit": "packages/kit" },
    task: "test",
  };
}

// ── 阴性对照：干净仓库 → 必须无问题 ─────────────────────────────────────
const clean = auditCacheKeys(cleanRepo());
record("inputs 完整且上游经 transit 链入 → 必须绿", clean.length === 0, clean.join("\n"));

// ── 阳性 1：包内被跟踪文件不在 inputs → 必须红并点名文件 ─────────────────
{
  const repo = cleanRepo();
  repo.trackedFiles.push("apps/app/app/_layout.tsx");
  const p = auditCacheKeys(repo);
  record(
    "包内跟踪文件漏出 inputs → 必须红并点名",
    p.some((m) => m.includes("@x/app#test") && m.includes("app/_layout.tsx")),
    `没点名漏掉的文件：${p.join("; ") || "（无问题）"}`,
  );
}

// ── 阴性：登记的说明文档（README / CONTEXT / AGENTS …）有意排出 inputs → 必须绿 ──
{
  const repo = cleanRepo();
  repo.trackedFiles.push("apps/app/README.md", "apps/app/CONTEXT.md", "apps/app/docs/AGENTS.md");
  const p = auditCacheKeys(repo);
  record("登记的说明文档不在 inputs → 必须绿", p.length === 0, p.join("; "));
}

// ── 阳性：没登记的 .md（可能被代码读取的数据 / 模板）漏出 inputs → 必须红 ──
{
  const repo = cleanRepo();
  repo.trackedFiles.push("apps/app/src/prompt.md");
  const p = auditCacheKeys(repo);
  record(
    "未登记的 .md 漏出 inputs → 必须红并点名",
    p.some((m) => m.includes("@x/app#test") && m.includes("src/prompt.md")),
    `没点名漏掉的文件：${p.join("; ") || "（无问题）"}`,
  );
}

// ── 阳性 2：上游 workspace 包没进依赖链 → 必须红并点名上游 ───────────────
{
  const repo = cleanRepo();
  repo.tasks[1] = task("@x/app", "apps/app", ["package.json", "src/b.ts", "vitest.config.mjs"], []);
  const p = auditCacheKeys(repo);
  record(
    "上游 workspace 包不在依赖链 → 必须红并点名",
    p.some((m) => m.includes("@x/app#test") && m.includes("@x/kit")),
    `没点名断开的上游：${p.join("; ") || "（无问题）"}`,
  );
}

// ── 阳性 3：上游的上游也要经链入（传递闭包，不是只看直接依赖的 task）──────
{
  const repo = cleanRepo();
  repo.tasks.push(task("@x/base", "packages/base", ["package.json"], []), {
    ...task("@x/base", "packages/base", [], []),
    taskId: "@x/base#transit",
    task: "transit",
  });
  repo.workspaceDeps["@x/kit"] = ["@x/base"];
  repo.workspaceDirs["@x/base"] = "packages/base";
  repo.trackedFiles.push("packages/base/package.json");
  // kit#transit 没把 base#transit 链进来 → app 与 kit 的测试都看不见 base 的改动
  const p = auditCacheKeys(repo);
  record(
    "间接上游断链 → 必须红",
    p.some((m) => m.includes("@x/base")),
    `没发现间接上游断链：${p.join("; ") || "（无问题）"}`,
  );
}

// ── 阴性：子包目录里的文件归子包，不算父包漏掉 ──────────────────────────
{
  const repo = cleanRepo();
  repo.workspaceDirs["@x/nested"] = "packages/kit/fixture-pkg";
  repo.trackedFiles.push("packages/kit/fixture-pkg/index.ts");
  const p = auditCacheKeys(repo);
  record("嵌套子包的文件不算父包漏掉 → 必须绿", p.length === 0, p.join("; "));
}

// ── 阴性：包没有该 script（dry-run 标 <NONEXISTENT>）→ 不执行也不缓存，不审 ──
{
  const repo = cleanRepo();
  repo.tasks.push({
    ...task("@x/docs", "packages/docs", [], []),
    command: "<NONEXISTENT>",
  });
  repo.workspaceDirs["@x/docs"] = "packages/docs";
  repo.workspaceDeps["@x/docs"] = ["@x/kit"];
  repo.trackedFiles.push("packages/docs/README.md");
  const p = auditCacheKeys(repo);
  record("没有该 script 的包不审 → 必须绿", p.length === 0, p.join("; "));
}

// ── 阳性：inputs 罩进运行产物（别的包的 .turbo 日志 / node_modules）→ 每跑一次键就变，缓存永不命中 ──
// SIGLA-2502 实测：lint 的 `$TURBO_ROOT$/tooling/eslint-rules/**` 罩进了 eslint-rules 自己的
// `.turbo/turbo-lint.log`，第二遍 lint 46 个包全 miss。
{
  const repo = cleanRepo();
  repo.tasks[1].inputs["../../tooling/rules/.turbo/turbo-lint.log"] = "h";
  repo.tasks[1].inputs["../../tooling/rules/node_modules/.vite/results.json"] = "h";
  const p = auditCacheKeys(repo);
  record(
    "inputs 含 .turbo / node_modules 运行产物 → 必须红并点名",
    p.some((m) => m.includes("@x/app#test") && m.includes(".turbo/turbo-lint.log")) &&
      p.some((m) => m.includes("node_modules/.vite/results.json")),
    `没点名运行产物：${p.join("; ") || "（无问题）"}`,
  );
}

// ── 阳性：没有任何 task = 审计了个寂寞，必须红（dry-run 解析错位时不许静默放行）──
{
  const repo = cleanRepo();
  repo.tasks = [];
  const p = auditCacheKeys(repo);
  record("dry-run 里没有目标 task → 必须红", p.length > 0, "空集静默放行了");
}

// ── 根层文件（SIG-95）：每个 test task 的 inputs 必须罩住根层非文档文件，或该文件登记排除理由 ──

// 阳性：task 的 inputs 漏掉根文件 → 必须红并点名 task + 文件。
{
  const p = auditRootFileInputs({
    tasks: [{ taskId: "@x/app#test", directory: "apps/app", inputs: { "package.json": "h" } }],
    rootFiles: ["tsconfig.json"],
    exclusions: {},
  });
  record(
    "test task 漏掉根文件 → 必须红并点名",
    p.length === 1 && p[0].includes("@x/app#test") && p[0].includes("tsconfig.json"),
    `没点名漏掉的根文件：${p.join("; ") || "（无问题）"}`,
  );
}

// 阳性：包内 turbo.json 覆盖 inputs 时数组不继承根配置——只罩住其中一个包也必须红。
{
  const p = auditRootFileInputs({
    tasks: [
      { taskId: "@x/app#test", directory: "apps/app", inputs: { "../../tsconfig.json": "h" } },
      { taskId: "@x/kit#test", directory: "packages/kit", inputs: { "package.json": "h" } },
    ],
    rootFiles: ["tsconfig.json"],
    exclusions: {},
  });
  record(
    "覆盖 inputs 的包漏掉根文件 → 必须红并点名该包",
    p.length === 1 && p[0].includes("@x/kit#test") && !p[0].includes("@x/app#test"),
    `没点名覆盖后漏键的包：${p.join("; ") || "（无问题）"}`,
  );
}

// 阴性：根文件已进每个 task 的 inputs / 登记排除表 / 本身是文档 → 必须绿。
{
  const p = auditRootFileInputs({
    tasks: [
      { taskId: "@x/app#test", directory: "apps/app", inputs: { "../../tsconfig.json": "h" } },
      { taskId: "@x/kit#test", directory: "packages/kit", inputs: { "../../tsconfig.json": "h" } },
    ],
    rootFiles: ["tsconfig.json", ".gitignore", "README.md", "ARCHITECTURE.md"],
    exclusions: { ".gitignore": "只影响未跟踪文件" },
  });
  record("根文件已进 inputs / 排除表，或本身是文档 → 必须绿", p.length === 0, p.join("; "));
}

for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.label}`);
if (failures.length > 0) {
  console.error(`\n✗ turbo 缓存审计红绿环：${failures.length}/${checks.length} 项失败`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`\n✓ turbo 缓存审计红绿环：${checks.length}/${checks.length} 通过`);
