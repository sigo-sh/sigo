#!/usr/bin/env node
// wallet-custody-fixtures.mjs — 钱包托管判别式两条闸的**捕获率红绿环**（#108 / SIGLA-1706）。
//
// 分工照 arch-rule-fixtures.mjs 那套：
//   - arch-glob-coverage 守「规则**指着**东西」（WALLET_CUSTODY_FILES 没变成空集）
//   - 本探针守「规则**咬得动**」（造违规必红、白名单内必绿）
// glob 命中一堆文件但 esquery 匹配写错 / 白名单判反了，前者照样全绿。
//
// 三条设计约束，都是被真实失败模式逼出来的：
//   ① **阳性样本铺满三桶**（apps/web · apps/mobile 的 src 与 expo-router 桶 · contexts）。
//      只在 apps/web 造样本的话，谁把白名单放宽成 `"contexts/"` 来解一次构建，这个环照样 6/6 绿——
//      闸恰好在它要保护的那层死掉，且全仓存量扫描也一起变绿（豁免了就不报了）。
//   ② **阳性样本覆盖多种语法形状**（裸成员 / 可选链 / 解构 / switch / 字面量在左）。
//      规则最初只认裸 `w.custody ===`，而真实写法五花八门——单形状样本证不出什么。
//   ③ **阴性对照优先用真实白名单文件**（walletCapabilities）。
//      样本不是我造的，白名单路径匹配一写反立刻红。
//
// 样本必须落在真实路径下（规则按路径判白名单）：虚拟路径进程内 lint，不落盘
// （scripts/lib/eslint-fixture-linter.mjs）。
// 「全仓存量为 0」不在这里验：规则是 error 级，lint job 每轮用同一份配置全仓跑，存量一条就红。
// 用法：node scripts/wallet-custody-fixtures.mjs
import path from "node:path";

import { FixtureLinter, ROOT } from "./lib/eslint-fixture-linter.mjs";

const RULE_PREFIX = "wallet-custody/";
const CUSTODY_RULE = "wallet-custody/no-bare-custody-comparison";
const RETIRED_RULE = "wallet-custody/no-retired-custody-vocabulary";

const tmp = (rel) => path.join(ROOT, rel);

/** 阳性样本：路径 → 该文件必须触发的 ruleId。刻意铺满三桶 + 多种语法形状。 */
const POSITIVE_SAMPLES = [
  {
    label: '壳(web) 裸成员比较 `w.custody === "phone"`',
    file: tmp("apps/web/src/account/__fixtureTmpCustodyMember.ts"),
    rule: CUSTODY_RULE,
    code: `export function probe(w: { custody: "local" | "phone" }): boolean {
  return w.custody === "phone";
}
`,
  },
  {
    label: '壳(web) 可选链 `w?.custody !== "local"`',
    file: tmp("apps/web/src/account/__fixtureTmpCustodyOptional.ts"),
    rule: CUSTODY_RULE,
    code: `export function probe(w: { custody: "local" | "phone" } | null): boolean {
  return w?.custody !== "local";
}
`,
  },
  {
    label: '内核(contexts) 解构后比较 `custody === "local"`',
    file: tmp("contexts/account/src/domain/__fixtureTmpCustodyDestructured.ts"),
    rule: CUSTODY_RULE,
    code: `export function probe(w: { custody: "local" | "phone" }): boolean {
  const { custody } = w;
  return custody === "local";
}
`,
  },
  {
    label: "壳(mobile src) `switch (w.custody)`",
    file: tmp("apps/mobile/src/platform/__fixtureTmpCustodySwitch.ts"),
    rule: CUSTODY_RULE,
    code: `export function probe(w: { custody: "local" | "phone" }): string {
  switch (w.custody) {
    case "local":
      return "a";
    default:
      return "b";
  }
}
`,
  },
  {
    label: "壳(mobile expo-router 桶) 裸成员比较",
    file: tmp("apps/mobile/app/__fixtureTmpCustodyRoute.ts"),
    rule: CUSTODY_RULE,
    code: `export function probe(w: { custody: "local" | "phone" }): boolean {
  return w.custody === "local";
}
`,
  },
  // ── ADR-0207 新值域 `phone`：规则的取值集合漏扩一个，对应样本即红 ──────────────
  {
    label: '内核(contexts) 新值域 `"phone" !== w?.custody`（字面量在左 + 可选链）',
    file: tmp("contexts/account/src/application/__fixtureTmpCustodyPhone.ts"),
    rule: CUSTODY_RULE,
    code: `export function probe(w: { custody: "local" | "phone" } | null): boolean {
  return "phone" !== w?.custody;
}
`,
  },
  {
    label: '壳(web) 新值域 解构后 `custody !== "phone"`',
    file: tmp("apps/web/src/account/__fixtureTmpCustodyPhoneDestructured.ts"),
    rule: CUSTODY_RULE,
    code: `export function probe(w: { custody: "local" | "phone" }): boolean {
  const { custody } = w;
  return custody !== "phone";
}
`,
  },
  // ── 退役词汇（SIGLA-1489 / SIGLA-1706）：旧值 `embedded` / `social` / `external` 与 `walletIndex`
  //    回流必红；**测试文件不豁免** ──────────
  {
    label: '壳(web 测试) 夹具 `{ custody: "embedded" }`——测试不豁免',
    file: tmp("apps/web/src/account/__fixtureTmpRetiredCustody.test.ts"),
    rule: RETIRED_RULE,
    code: `export const wallet = { address: "0x0", custody: "embedded" };
`,
  },
  {
    label: '内核(contexts 测试) 夹具 `{ custody: "external" }`——外部钱包已退役',
    file: tmp("contexts/account/src/domain/__fixtureTmpRetiredExternal.test.ts"),
    rule: RETIRED_RULE,
    code: `export const wallet = { address: "0x0", custody: "external" };
`,
  },
  {
    label:
      '壳(mobile src) `w.custody === "social"`——Privy 托管已退役（值域已无此值，另一条闸不咬）',
    file: tmp("apps/mobile/src/platform/__fixtureTmpRetiredSocial.ts"),
    rule: RETIRED_RULE,
    code: `export function probe(w: { custody: string }): boolean {
  return w.custody === "social";
}
`,
  },
  {
    label: '内核(contexts) 字面量在左 `"embedded" === w.custody`',
    file: tmp("contexts/account/src/domain/__fixtureTmpRetiredCompare.ts"),
    rule: RETIRED_RULE,
    code: `export function probe(w: { custody: string }): boolean {
  return "embedded" === w.custody;
}
`,
  },
  {
    label: '壳(web) `switch (w.custody) { case "external": … }`',
    file: tmp("apps/web/src/account/__fixtureTmpRetiredSwitch.ts"),
    rule: RETIRED_RULE,
    code: `export function probe(w: { custody: string }): string {
  switch (w.custody) {
    case "external":
      return "a";
    default:
      return "b";
  }
}
`,
  },
  {
    label: "壳(mobile src) 成员读 `w.walletIndex`",
    file: tmp("apps/mobile/src/platform/__fixtureTmpWalletIndex.ts"),
    rule: RETIRED_RULE,
    code: `export function probe(w: { walletIndex: number | null }): boolean {
  return w.walletIndex === 0;
}
`,
  },
  {
    label: '内核(contexts 测试) 字符串键 `w["walletIndex"]`',
    file: tmp("contexts/account/src/application/__fixtureTmpWalletIndex.test.ts"),
    rule: RETIRED_RULE,
    code: `export function probe(w: Record<string, unknown>): unknown {
  return w["walletIndex"];
}
`,
  },
];

// 白名单里的**真实**文件（不是造出来的样本）：谓词家，`custody` 判别式唯一的合法读处。
const REAL_ALLOWED = ["contexts/account/src/domain/walletCapabilities.ts"].map((rel) =>
  path.join(ROOT, rel),
);

const failures = [];
const checks = [];

function record(label, ok, detail) {
  checks.push({ label, ok });
  if (!ok) failures.push(`${label} — ${detail}`);
}

const linter = new FixtureLinter();

/** 该目标命中的本插件 error 级违规，按文件列出。 */
async function walletCustodyHits(targets) {
  return [...(await linter.lint(targets)).entries()].flatMap(([file, messages]) =>
    messages
      .filter((m) => m.severity === 2 && m.ruleId?.startsWith(RULE_PREFIX))
      .map((m) => `${path.relative(ROOT, file)}:${m.ruleId}`),
  );
}

// ── 阳性：每个样本都必须被**它那条**规则以 error 级咬到 ──────────────
for (const s of POSITIVE_SAMPLES) {
  const hit = (await linter.errorRuleIds([s])).has(s.rule);
  record(`必须报错：${s.label}`, hit, `${s.rule} 未以 error 级触发`);
}

// ── 阴性：真实白名单文件必须零命中 ──────────────────────────────────
// 谓词家改成能力表后不再裸比较、留作路径对照；是真文件非造样本；
// 白名单路径匹配一写反（或锚点算错）、或规则误咬能力表的 `CAPABILITIES[w.custody]` 读法立刻红。
const realHits = await walletCustodyHits(REAL_ALLOWED);
record(
  "真实白名单文件（谓词家 walletCapabilities）必须零命中",
  realHits.length === 0,
  `误报了：${realHits.join(", ")}`,
);

for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.label}`);

if (failures.length > 0) {
  console.error(
    `\n❌ 钱包托管判别式闸捕获率异常（${failures.length}/${checks.length} 项失败）：\n`,
  );
  for (const f of failures) console.error(`  ${f}`);
  console.error(
    "\n闸「指着东西」（arch-glob-coverage 绿）不等于「咬得动」。\n" +
      "规则或白名单改动后必须让本探针重新变绿，否则 #107 收敛掉的裸 custody 判别会悄悄长回来。\n",
  );
  process.exit(1);
}

console.log(
  `\n✅ 钱包托管判别式闸捕获率 OK：${checks.length}/${checks.length} 项` +
    `（${POSITIVE_SAMPLES.length} 项阳性 + 1 项真实文件阴性对照）。`,
);
