#!/usr/bin/env node
// screen-identity-gate-fixtures.mjs — screens 不得自判身份闸的**捕获率红绿环**（SIGLA-824）。
//
// 分工照 wallet-custody-fixtures.mjs 那套：
//   - arch-glob-coverage 守「规则**指着**东西」（SCREEN_IDENTITY_GATE_FILES 没变成空集）
//   - 本探针守「规则**咬得动**」（造违规必红、白名单内必绿）
//
// 样本必须落在真实路径下（规则按路径判白名单）：虚拟路径进程内 lint，不落盘
// （scripts/lib/eslint-fixture-linter.mjs）。
// 「全仓存量为 0」不在这里验：规则是 error 级，lint job 每轮用同一份配置全仓跑，存量一条就红。
// 用法：node scripts/screen-identity-gate-fixtures.mjs
import path from "node:path";

import { FixtureLinter, ROOT } from "./lib/eslint-fixture-linter.mjs";

const RULE_PREFIX = "screen-identity-gate/";
const HOOK_RULE = "screen-identity-gate/no-screen-identity-hook";
const COMPARISON_RULE = "screen-identity-gate/no-screen-identity-comparison";

const tmp = (rel) => path.join(ROOT, rel);

/** 阳性样本：路径 → 该文件必须触发的 ruleId。覆盖两条规则 + 多种语法形状。 */
const POSITIVE_SAMPLES = [
  {
    label: "裸调用 `useReadIdentity()`",
    file: tmp("apps/mobile/src/screens/__fixtureTmpHookCall.ts"),
    rule: HOOK_RULE,
    code: `import { useReadIdentity } from "../platform/auth/readIdentityContext";

export function probe(): unknown {
  return useReadIdentity();
}
`,
  },
  {
    label: '`identity.status === "authenticated"` 裸比较',
    file: tmp("apps/mobile/src/screens/__fixtureTmpStatusEquals.ts"),
    rule: COMPARISON_RULE,
    code: `export function probe(identity: { status: string }): boolean {
  return identity.status === "authenticated";
}
`,
  },
  {
    label: '`identity?.provenance !== "live"` 可选链裸比较',
    file: tmp("apps/mobile/src/screens/__fixtureTmpProvenanceOptional.ts"),
    rule: COMPARISON_RULE,
    code: `export function probe(identity?: { provenance: string }): boolean {
  return identity?.provenance !== "live";
}
`,
  },
  {
    label: '解构后比较 `status === "unauthenticated"`',
    file: tmp("apps/mobile/src/screens/__fixtureTmpStatusDestructured.ts"),
    rule: COMPARISON_RULE,
    code: `export function probe(identity: { status: string }): boolean {
  const { status } = identity;
  return status === "unauthenticated";
}
`,
  },
  {
    label: "`switch (identity.status)`",
    file: tmp("apps/mobile/src/screens/__fixtureTmpStatusSwitch.ts"),
    rule: COMPARISON_RULE,
    code: `export function probe(identity: { status: string }): string {
  switch (identity.status) {
    case "authenticated":
      return "a";
    default:
      return "b";
  }
}
`,
  },
  {
    label: "嵌套面目录（trade/positions/close）裸调用",
    file: tmp("apps/mobile/src/screens/trade/positions/close/__fixtureTmpNestedHookCall.ts"),
    rule: HOOK_RULE,
    code: `import { useReadIdentity } from "../../../../platform/auth/readIdentityContext";

export function probe(): unknown {
  return useReadIdentity();
}
`,
  },
];

// 白名单里的**真实**文件（不是造出来的样本）：渲染门本体 + context 定义，各自含裸 status 比较 / 裸调用。
const REAL_ALLOWED = [
  "apps/mobile/src/platform/auth/AuthGate.tsx",
  "apps/mobile/src/platform/auth/readIdentityContext.ts",
  "apps/mobile/src/platform/auth/authGateBranch.ts",
].map((rel) => path.join(ROOT, rel));

const failures = [];
const checks = [];

function record(label, ok, detail) {
  checks.push({ label, ok });
  if (!ok) failures.push(`${label} — ${detail}`);
}

const linter = new FixtureLinter();

/** 该目标命中的本插件 error 级违规，按文件列出。 */
async function screenIdentityGateHits(targets) {
  return [...(await linter.lint(targets)).entries()].flatMap(([file, messages]) =>
    messages
      .filter((m) => m.severity === 2 && m.ruleId?.startsWith(RULE_PREFIX))
      .map((m) => `${path.relative(ROOT, file)}:${m.ruleId}`),
  );
}

for (const s of POSITIVE_SAMPLES) {
  const hit = (await linter.errorRuleIds([s])).has(s.rule);
  record(`必须报错：${s.label}`, hit, `${s.rule} 未以 error 级触发`);
}

const realHits = await screenIdentityGateHits(REAL_ALLOWED);
record(
  "真实白名单文件（渲染门 + context 定义 + 分支判定）必须零命中",
  realHits.length === 0,
  `误报了：${realHits.join(", ")}`,
);

for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.label}`);

if (failures.length > 0) {
  console.error(
    `\n❌ screens 身份自判闸捕获率异常（${failures.length}/${checks.length} 项失败）：\n`,
  );
  for (const f of failures) console.error(`  ${f}`);
  console.error(
    "\n闸「指着东西」（arch-glob-coverage 绿）不等于「咬得动」。\n" +
      "规则或白名单改动后必须让本探针重新变绿，否则 screens 自判身份的塌陷会悄悄长回来（SIGLA-824）。\n",
  );
  process.exit(1);
}

console.log(
  `\n✅ screens 身份自判闸捕获率 OK：${checks.length}/${checks.length} 项` +
    `（${POSITIVE_SAMPLES.length} 项阳性 + 1 项真实文件阴性对照）。`,
);
