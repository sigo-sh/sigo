#!/usr/bin/env node
// quote-format-gate-fixtures.mjs — 金额舍位手搓闸的**捕获率红绿环**（SIGLA-735 / ADR-0132 决策 5）。
//
// 分工照 scripts/wallet-custody-fixtures.mjs：
//   - arch-glob-coverage 守「规则**指着**东西」（QUOTE_FORMAT_GATE_FILES 没变成空集）
//   - quote-format-gate-baseline 守「欠债清单只减不增」
//   - 本探针守「规则**咬得动**」——造违规必红、白名单必绿、两个出口必绿、baseline 额度用尽必红
//
// 四条设计约束，都是这条闸特有的失败模式：
//   ① **阳性样本铺满三桶**（apps/web · apps/mobile 的 src 与 expo-router 桶 · contexts 非 domain 层）。
//      只在 apps/web 造样本的话，谁把白名单放宽成 "contexts/" 解一次构建，这个环照样全绿。
//   ② **阳性覆盖三种禁止形态**（toFixed / toFormat / 裸 ROUND_*）。三者是三条独立的 AST 匹配，
//      单形态样本只证得出其中一条活着。
//   ③ **两个出口各有绿色样本**。禁了却不给出口，迁移永远到不了零命中——出口要是自己报红，
//      SIGLA-736~740 五张迁移票会集体卡住，而闸本身看起来「工作正常」。
//   ④ **baseline 额度必须验到「用尽即报」**。这是全闸最容易假绿的地方：额度写成「整文件豁免」
//      的话，104 个存量文件会变成 104 个永久免检区，而全仓扫描依然 0 命中、依然绿。
//
// 样本必须落在真实路径下（规则按路径判白名单、按路径查 baseline 额度）：用虚拟路径进程内 lint，
// 不落盘（scripts/lib/eslint-fixture-linter.mjs）。
// 用法：node scripts/quote-format-gate-fixtures.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { FixtureLinter, ROOT } from "./lib/eslint-fixture-linter.mjs";

const RULE_PREFIX = "quote-format-gate/";
const MANUAL_RULE = "quote-format-gate/no-manual-quote-rounding";
const BARE_MODE_RULE = "quote-format-gate/no-bare-rounding-mode";
const PERCENT_RULE = "quote-format-gate/no-raw-percent-display";
const GROUPING_RULE = "quote-format-gate/no-raw-number-grouping";
const BARE_TOFIXED_RULE = "quote-format-gate/no-bare-tofixed-display";
const DESCRIPTION_RULE = "@eslint-community/eslint-comments/require-description";

const tmp = (rel) => path.join(ROOT, rel);

/** 阳性样本：路径 → 该文件必须触发的 ruleId。铺满三桶 × 三种禁止形态。 */
const POSITIVE_SAMPLES = [
  {
    label: "百分比闸：web Template 动态精度展示",
    file: tmp("apps/web/src/pages/__fixtureTmpPercentTemplate.ts"),
    rule: PERCENT_RULE,
    hits: 2,
    code: 'import type BigNumber from "bignumber.js";\nexport function probe(value: BigNumber, digits: number): string { return `${value.toFixed(2)}% / ${value.toFixed(digits)}%`; }\n',
  },
  {
    label: "百分比闸：web Jsx 动态精度展示",
    file: tmp("apps/web/src/pages/__fixtureTmpPercentJsx.tsx"),
    rule: PERCENT_RULE,
    hits: 2,
    code: 'import type BigNumber from "bignumber.js";\nexport function Probe({ value, digits }: { value: BigNumber; digits: number }) { return <span>{value.toFixed(2)}% / {value.toFixed(digits)}%</span>; }\n',
  },
  {
    label: "百分比闸：widget Template 动态精度展示",
    file: tmp("packages/widgets/src/order-book/components/__fixtureTmpPercentTemplate.ts"),
    rule: PERCENT_RULE,
    hits: 2,
    code: 'import type BigNumber from "bignumber.js";\nexport function probe(value: BigNumber, digits: number): string { return `${value.toFixed(2)}% / ${value.toFixed(digits)}%`; }\n',
  },
  {
    label: "百分比闸：widget Jsx 动态精度展示",
    file: tmp("packages/widgets/src/order-book/components/__fixtureTmpPercentJsx.tsx"),
    rule: PERCENT_RULE,
    hits: 2,
    code: 'import type BigNumber from "bignumber.js";\nexport function Probe({ value, digits }: { value: BigNumber; digits: number }) { return <span>{value.toFixed(2)}% / {value.toFixed(digits)}%</span>; }\n',
  },
  {
    label: "壳(web) `.toFixed(2)`",
    file: tmp("apps/web/src/pages/__fixtureTmpToFixed.ts"),
    rule: MANUAL_RULE,
    code: `import BigNumber from "bignumber.js";

export function probe(value: BigNumber): string {
  return value.toFixed(2);
}
`,
  },
  {
    label: "壳(mobile expo-router 桶) `.toFormat(2)`",
    file: tmp("apps/mobile/app/__fixtureTmpToFormat.ts"),
    rule: MANUAL_RULE,
    code: `import BigNumber from "bignumber.js";

export function probe(value: BigNumber): string {
  return value.toFormat(2);
}
`,
  },
  {
    label: "壳(mobile src) 裸 `BigNumber.ROUND_HALF_UP`",
    file: tmp("apps/mobile/src/platform/__fixtureTmpRoundingMode.ts"),
    rule: BARE_MODE_RULE,
    code: `import BigNumber from "bignumber.js";

export function probe(value: BigNumber): string {
  return value.decimalPlaces(2, BigNumber.ROUND_HALF_UP).toString();
}
`,
  },
  {
    label: "内核(contexts 非 domain 层) `.toFixed(4)`",
    file: tmp("contexts/perps/src/application/__fixtureTmpToFixed.ts"),
    rule: MANUAL_RULE,
    code: `import BigNumber from "bignumber.js";

export function probe(value: BigNumber): string {
  return value.toFixed(4);
}
`,
  },
  {
    label: "无理由的 eslint-disable 本身报错（出口 2 的门槛）",
    file: tmp("apps/web/src/pages/__fixtureTmpBareDisable.ts"),
    rule: DESCRIPTION_RULE,
    code: `import BigNumber from "bignumber.js";

export function probe(value: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding
  return value.toFixed(2);
}
`,
  },
  {
    label: "分隔符闸：壳(web) `new Intl.NumberFormat`",
    file: tmp("apps/web/src/pages/__fixtureTmpIntlNumberFormat.ts"),
    rule: GROUPING_RULE,
    code: `export function probe(value: number): string {
  return new Intl.NumberFormat("de-DE").format(value);
}
`,
  },
  {
    label: "分隔符闸：contexts domain 照样拦 `.toFormat()`（domain 只豁免舍位，不豁免分隔符）",
    file: tmp("contexts/perps/src/domain/__fixtureTmpToFormatGrouping.ts"),
    rule: GROUPING_RULE,
    code: `import BigNumber from "bignumber.js";

export function probe(value: BigNumber): string {
  return value.toFormat();
}
`,
  },
  {
    label: "展示闸（SIGLA-1279）：壳(web) 模板串裸 `toFixed`",
    file: tmp("apps/web/src/pages/__fixtureTmpBareToFixedTemplate.ts"),
    rule: BARE_TOFIXED_RULE,
    code: `import type BigNumber from "bignumber.js";

export function probe(value: BigNumber): string {
  return \`\${value.toFixed(2)} USDC\`;
}
`,
  },
  {
    label: "展示闸：壳(web) JSX 子节点裸 `toFixed`",
    file: tmp("apps/web/src/pages/__fixtureTmpBareToFixedJsx.tsx"),
    code: `import type BigNumber from "bignumber.js";
export function Probe({ value }: { value: BigNumber }) { return <span>{value.toFixed(2)}</span>; }
`,
    rule: BARE_TOFIXED_RULE,
  },
  {
    label:
      "展示闸：壳(mobile src) lingui 对象插值里的裸 `toFixed`（`TemplateLiteral > ObjectExpression > Property > CallExpression`）",
    file: tmp("apps/mobile/src/platform/__fixtureTmpBareToFixedLingui.ts"),
    rule: BARE_TOFIXED_RULE,
    code: `import type BigNumber from "bignumber.js";
import { msg } from "@lingui/core/macro";

export function probe(value: BigNumber) {
  return msg({ message: \`Withdraw \${{ net: value.toFixed() }} USDC\` });
}
`,
  },
  {
    label: "展示闸：内核(contexts 非 domain 层) 模板串裸 `toFixed`",
    file: tmp("contexts/perps/src/application/__fixtureTmpBareToFixed.ts"),
    rule: BARE_TOFIXED_RULE,
    code: `import type BigNumber from "bignumber.js";

export function probe(value: BigNumber): string {
  return \`\${value.toFixed(2)} USDC\`;
}
`,
  },
];

/** 阴性样本：必须零命中本插件。白名单三处 + 测试 + 两个出口。 */
const NEGATIVE_SAMPLES = [
  {
    label: "百分比闸：widget 本地化模板与 JSX 展示",
    file: tmp("packages/widgets/src/order-book/components/__fixtureTmpPercentExit.tsx"),
    code: 'import { formatPercent, withThousands } from "@sigla/shared-kernel";\nimport type BigNumber from "bignumber.js";\nexport function Probe({value}:{value:BigNumber}) { const text = `${withThousands(formatPercent(value, 4))}%`; return <span>{text}{withThousands(formatPercent(value, 3))}%</span>; }\n',
  },
  {
    label: "百分比闸：widget JSX style 宽度",
    file: tmp("packages/widgets/src/order-book/components/__fixtureTmpPercentStyle.tsx"),
    code: 'import type BigNumber from "bignumber.js";\nexport function Probe({value,digits}:{value:BigNumber;digits:number}) { return <div style={{width:`${value.toFixed(digits)}%`}} />; }\n',
  },
  {
    label: "百分比闸：web CSS width 属性",
    file: tmp("apps/web/src/pages/__fixtureTmpPercentWidth.ts"),
    code: 'import type BigNumber from "bignumber.js";\nexport function probe(value: BigNumber, digits:number) { return { width:`${value.toFixed(digits)}%` }; }\n',
  },
  {
    label: "百分比闸：web CSS gradient 函数",
    file: tmp("apps/web/src/pages/__fixtureTmpPercentGradient.ts"),
    code: 'import type BigNumber from "bignumber.js";\nexport function probe(value:BigNumber,digits:number) { return `linear-gradient(red ${value.toFixed(digits)}%, blue 100%)`; }\n',
  },
  {
    label: "百分比闸：web 普通定长数字不是百分比",
    file: tmp("apps/web/src/pages/__fixtureTmpFixedDecimal.ts"),
    code: 'import type BigNumber from "bignumber.js";\nexport function probe(value:BigNumber,digits:number):string { return value.toFixed(digits); }\n',
  },
  {
    label: "白名单：contexts/*/src/domain（合法金融算术层）",
    file: tmp("contexts/perps/src/domain/__fixtureTmpDomainRounding.ts"),
    code: `import BigNumber from "bignumber.js";

export function probe(value: BigNumber): string {
  return value.toFixed(6, BigNumber.ROUND_FLOOR);
}
`,
  },
  {
    label: "白名单：apps/web/e2e（差分快照按定义手搓定长串）",
    file: tmp("apps/web/e2e/differential/__fixtureTmpSnapshot.ts"),
    code: `import BigNumber from "bignumber.js";

export function probe(value: BigNumber): string {
  return value.toFixed(3);
}
`,
  },
  {
    label: "白名单：测试文件（夹具造期望值不是展示决策）",
    file: tmp("apps/web/src/pages/__fixtureTmpRounding.test.ts"),
    code: `import BigNumber from "bignumber.js";

export function probe(value: BigNumber): string {
  return value.toFixed(2);
}
`,
  },
  {
    label: "出口 1：无量纲值走 `formatPercent(value, decimals)`",
    file: tmp("apps/web/src/pages/__fixtureTmpPercentExit.ts"),
    code: `import { formatOfficialQuote, formatPercent } from "@sigla/shared-kernel";
import type BigNumber from "bignumber.js";

export function probe(rate: BigNumber, notional: BigNumber): string {
  return \`\${formatPercent(rate.times(100), 4)}% · \${formatOfficialQuote(notional)}\`;
}
`,
  },
  {
    label: "出口 2：带理由的 eslint-disable",
    file: tmp("apps/web/src/pages/__fixtureTmpDisableWithReason.ts"),
    code: `import BigNumber from "bignumber.js";

export function probe(value: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding, quote-format-gate/no-raw-percent-display, quote-format-gate/no-bare-tofixed-display -- CSS 宽度百分比，不是金额
  return \`\${value.toFixed(2)}%\`;
}
`,
  },
  {
    label: "分隔符闸出口：canonical 串套 `withThousands`",
    file: tmp("apps/web/src/pages/__fixtureTmpGroupingExit.ts"),
    code: `import { withThousands } from "@sigla/shared-kernel";
import type BigNumber from "bignumber.js";

export function probe(value: BigNumber): string {
  return withThousands(value.toFixed());
}
`,
  },
  {
    label: "展示闸出口：模板串插值里 `withThousands(x.toFixed())`（真正的「包了」形状）",
    file: tmp("apps/web/src/pages/__fixtureTmpBareToFixedExit.ts"),
    code: `import { withThousands } from "@sigla/shared-kernel";
import type BigNumber from "bignumber.js";

export function probe(value: BigNumber): string {
  return \`\${withThousands(value.toFixed())} USDC\`;
}
`,
  },
  {
    label: "展示闸：CSS 宽度（JSX style 属性）里的裸 `toFixed` 保持 canonical",
    file: tmp("apps/web/src/pages/__fixtureTmpBareToFixedCssStyle.tsx"),
    code: `import type BigNumber from "bignumber.js";
export function Probe({ value, digits }: { value: BigNumber; digits: number }) {
  return <div style={{ width: \`\${value.toFixed(digits)}%\` }} />;
}
`,
  },
  {
    label: "展示闸：JSX 属性值（非子节点，如回填 input value）不受管——只拦子节点展示文本",
    file: tmp("apps/web/src/pages/__fixtureTmpBareToFixedAttribute.tsx"),
    code: `import type BigNumber from "bignumber.js";
export function Probe({ value, onChange }: { value: BigNumber; onChange: (v: string) => void }) {
  return <input value={value.toFixed()} onChange={(e) => onChange(e.target.value)} />;
}
`,
  },
  {
    label: "展示闸：非模板串 / 非 JSX 的裸 `toFixed`（Max 回填值）不受管",
    file: tmp("apps/web/src/pages/__fixtureTmpBareToFixedCanonical.ts"),
    code: `import type BigNumber from "bignumber.js";

export function probe(value: BigNumber, onChange: (next: string) => void): void {
  onChange(value.toFixed());
}
`,
  },
];

/**
 * baseline 额度样本：一个**造出来的**壳文件，含 2 处同形态命中，配一份只给它 1 条额度的临时 baseline。
 * 断言「第 1 处被额度吃掉、第 2 处报错」——额度要是被写成「整文件豁免」，104 个存量文件就成了
 * 104 个永久免检区，而全仓扫描依然全绿，这是本闸最容易假绿的地方。
 *
 * 临时 baseline 走规则的 `QUOTE_FORMAT_GATE_BASELINE=<路径>` 口子，**不改真实存量文件、也不改真实
 * baseline**：验一条断言不值得把真·壳源码推上被误 commit 的风险（peer wallet-custody-fixtures 同口径）。
 * 真实 baseline 的「额度正好盖住存量」另有一条只读断言（见下面 REAL_FROZEN_FILE）。
 */
const QUOTA_FILE = tmp("apps/web/src/pages/__fixtureTmpQuota.ts");
const QUOTA_CODE = `import BigNumber from "bignumber.js";

export function first(value: BigNumber): string {
  return value.toFixed(2);
}

export function second(value: BigNumber): string {
  return value.toFixed(2);
}
`;
const QUOTA_BASELINE_FILE = path.join(
  fs.mkdtempSync(path.join(os.tmpdir(), "sigla-quote-gate-")),
  "quota.baseline.json",
);
const QUOTA_BASELINE = {
  violations: {
    "apps/web/src/pages/__fixtureTmpQuota.ts": { "no-manual-quote-rounding::toFixed(2)": 1 },
  },
};

/** 真实存量文件：baseline 原样必须盖住它（只读断言，不改文件）。 */
const REAL_FROZEN_FILE = tmp("contexts/prediction/src/headless/format/predictionFormat.ts");

const failures = [];
const checks = [];

function record(label, ok, detail) {
  checks.push({ label, ok });
  if (!ok) failures.push(`${label} — ${detail}`);
}

const linter = new FixtureLinter();

/**
 * 对目标跑真实配置的 eslint（进程内、样本不落盘，见 scripts/lib/eslint-fixture-linter.mjs），
 * 返回 `[{ file, messages: [{ruleId, line}] }]`。只留 error 级——规则都必须是 error，
 * 降成 warn 时阳性断言就红（这正是我们要的）。
 * `env` 只在本次 lint 期间生效（baseline 口子由规则按次读取）。
 */
async function lintReport(targets, env = {}) {
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    return [...(await linter.lint(targets)).entries()].map(([file, messages]) => ({
      file,
      messages: messages
        .filter((m) => m.ruleId && m.severity === 2)
        .map((m) => ({ ruleId: m.ruleId, line: m.line })),
    }));
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

/** 该目标命中的本插件违规（`文件:规则:行`）。 */
async function gateHits(targets, env = {}) {
  return (await lintReport(targets, env)).flatMap(({ file, messages }) =>
    messages
      .filter((m) => m.ruleId.startsWith(RULE_PREFIX))
      .map((m) => `${path.relative(ROOT, file)}:${m.ruleId}:${m.line}`),
  );
}

try {
  // ── 阳性：每个样本都必须被**它那条**规则咬到 ────────────────────────
  for (const s of POSITIVE_SAMPLES) {
    const hits = (await lintReport([s]))
      .flatMap((r) => r.messages)
      .filter((m) => m.ruleId === s.rule);
    const hit = hits.length === (s.hits ?? 1);
    record(`必须报错：${s.label}`, hit, `${s.rule} 期望 ${s.hits ?? 1} 次，实际 ${hits.length} 次`);
  }

  // ── 阴性：白名单 / 测试 / 两个出口必须零命中 ────────────────────────
  for (const s of NEGATIVE_SAMPLES) {
    const hits = await gateHits([s]);
    record(`必须放行：${s.label}`, hits.length === 0, `误报了：${hits.join(", ")}`);
  }

  for (const rel of [
    "packages/widgets/src/order-book/components/OrderBookRow.tsx",
    "apps/web/src/pages/trade/chart/fundingRateGradient.ts",
    "apps/web/src/pages/prediction/detail/trading/orderBookFormat.ts",
  ]) {
    const hits = await gateHits([tmp(rel)]);
    record(`真实 CSS 保持 canonical：${rel}`, hits.length === 0, `误报了：${hits.join(", ")}`);
  }

  // ── 阴性对照（真实文件）：门的实现本体自己不许被咬 ──────────────────
  // 这个文件今天就含 `toFixed(2, ROUND_HALF_UP)` 与三处 ROUND_FLOOR，是真样本非造样本；
  // 白名单路径一写反立刻红。
  const kernelHits = await gateHits([tmp("packages/shared-kernel/src/money/quoteDisplay.ts")]);
  record(
    "必须放行：kernel money/（四门与 formatPercent 的实现本体）",
    kernelHits.length === 0,
    `误报了：${kernelHits.join(", ")}`,
  );
  const numberFacadeHits = await gateHits([
    tmp("packages/shared-kernel/src/number/localeSeparators.ts"),
  ]);
  record(
    "必须放行：kernel number/（数字格式门面本体，读 Intl 分隔符）",
    numberFacadeHits.length === 0,
    `误报了：${numberFacadeHits.join(", ")}`,
  );

  // ── baseline 额度：真实存量文件原样绿 / 额度用尽即报 ──────────────
  // ① 真实存量文件（只读）：真 baseline 的额度正好盖住它。路径 / 指纹算法一写错立刻红。
  const frozenHits = await gateHits([REAL_FROZEN_FILE]);
  record(
    "真实 baseline 存量文件必须绿（额度正好盖住存量，非整文件豁免）",
    frozenHits.length === 0,
    `误报了：${frozenHits.join(", ")}`,
  );

  // ② 造样本 2 处命中 + 临时 baseline 只给 1 条额度 → 必须恰好报第 2 处。
  fs.writeFileSync(QUOTA_BASELINE_FILE, JSON.stringify(QUOTA_BASELINE));
  const quotaSample = { file: QUOTA_FILE, code: QUOTA_CODE };
  const withQuota = await gateHits([quotaSample], {
    QUOTE_FORMAT_GATE_BASELINE: QUOTA_BASELINE_FILE,
  });
  record(
    "额度用尽即报：2 处命中 + 1 条额度 → 恰好报后一处",
    withQuota.length === 1 && withQuota[0].endsWith(":8"),
    `期望恰好 1 条且落在第 8 行，实得：${withQuota.join(", ") || "零命中"}`,
  );

  // ③ 同一个样本换成「不读 baseline」→ 两处都报。证上一条的绿不是因为规则没咬，而是额度吃掉了一处。
  const withoutBaseline = await gateHits([quotaSample], { QUOTE_FORMAT_GATE_BASELINE: "off" });
  record(
    "同一样本在 baseline=off 下必须报满 2 处（证明额度是唯一变量）",
    withoutBaseline.length === 2,
    `期望 2 条，实得：${withoutBaseline.join(", ") || "零命中"}`,
  );
} finally {
  fs.rmSync(path.dirname(QUOTA_BASELINE_FILE), { recursive: true, force: true });
}

for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.label}`);

if (failures.length > 0) {
  console.error(`\n❌ 金额舍位闸捕获率异常（${failures.length}/${checks.length} 项失败）：\n`);
  for (const f of failures) console.error(`  ${f}`);
  console.error(
    "\n闸「指着东西」（arch-glob-coverage 绿）不等于「咬得动」。\n" +
      "规则 / 白名单 / baseline 额度逻辑改动后必须让本探针重新变绿，\n" +
      "否则 ADR-0132 收敛掉的舍位决策会照 SIGLA-727→定稿之间那个增长率（toFixed 114→216）长回来。\n",
  );
  process.exit(1);
}

console.log(
  `\n✅ 金额舍位闸捕获率 OK：${checks.length}/${checks.length} 项` +
    `（${POSITIVE_SAMPLES.length} 项阳性 + ${NEGATIVE_SAMPLES.length} 项阴性 + 5 项真实 CSS/门面对照 + 3 项 baseline 额度）。`,
);
