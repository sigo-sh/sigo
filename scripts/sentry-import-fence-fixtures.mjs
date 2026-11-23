#!/usr/bin/env node
// sentry-import-fence-fixtures.mjs — Sentry SDK 接线闸的**捕获率红绿环**（ADR-0317 §3，SIG-55）。
//
// 分工同 no-direct-id-lib-fixtures.mjs：arch-glob-coverage 守「规则指着东西」，本环守「规则咬得动」——
// 壳内任意文件 import `@sentry/*` 必红（多种 import 形状、三个壳 + Worker + contexts + 横向包），
// 白名单位置（各壳 `src/platform/observability/sentry.ts`、`packages/observability/**`）必绿，报错信息必须给修法。
// 样本按虚拟路径进程内 lint、不落盘（scripts/lib/eslint-fixture-linter.mjs）。
// 用法：node scripts/sentry-import-fence-fixtures.mjs
import path from "node:path";

import { FixtureLinter, ROOT } from "./lib/eslint-fixture-linter.mjs";

const RULE = "sentry-import-fence/sentry-import-fence";
const FIX_NEEDLE = "@sigla/observability";

const tmp = (rel) => path.join(ROOT, rel);

/** 阳性：必须被 RULE 咬到，且 message 给修法。 */
const POSITIVE_SAMPLES = [
  {
    label: "壳(web) 任意文件静态 import `@sentry/react`",
    file: tmp("apps/web/src/account/__fixtureTmpSentryStatic.ts"),
    code: `import { captureException } from "@sentry/react";\n\nexport const probe = (e: unknown): string => captureException(e);\n`,
  },
  {
    label: "壳(web) observability 目录里不是 sentry.ts 的兄弟文件",
    file: tmp("apps/web/src/platform/observability/__fixtureTmpSibling.ts"),
    code: `import * as Sentry from "@sentry/react";\n\nexport const probe = Sentry;\n`,
  },
  {
    label: "壳(web) 测试文件直接 init 真 SDK——测试不豁免",
    file: tmp("apps/web/src/boot/__fixtureTmpSentry.test.ts"),
    code: `import { init } from "@sentry/react";\n\nexport const probe = init;\n`,
  },
  {
    label: '壳(mobile) 动态 `await import("@sentry/react-native")`',
    file: tmp("apps/mobile/src/platform/__fixtureTmpSentryDynamic.ts"),
    code: `export async function probe(): Promise<unknown> {\n  return import("@sentry/react-native");\n}\n`,
  },
  {
    label: "Worker(server) 类型 import `@sentry/cloudflare`",
    file: tmp("apps/server/src/platform/__fixtureTmpSentryType.ts"),
    code: `import type { CloudflareOptions } from "@sentry/cloudflare";\n\nexport type Probe = CloudflareOptions;\n`,
  },
  {
    label: "Worker(bot) export-from `@sentry/core`",
    file: tmp("apps/bot/src/platform/__fixtureTmpSentryReexport.ts"),
    code: `export { captureException } from "@sentry/core";\n`,
  },
  {
    label: 'contexts 内核 `require("@sentry/browser")`',
    file: tmp("contexts/account/src/application/__fixtureTmpSentryRequire.ts"),
    code: `// eslint-disable-next-line @typescript-eslint/no-require-imports\nconst sentry = require("@sentry/browser") as unknown;\n\nexport const probe = sentry;\n`,
  },
  {
    label: '横向包(packages 非 observability) `export * from "@sentry/react"`',
    file: tmp("packages/uikit/src/__fixtureTmpSentryStar.ts"),
    code: `export * from "@sentry/react";\n`,
  },
];

/** 阴性：必须零命中。 */
const NEGATIVE_SAMPLES = [
  {
    label: "壳(web) 唯一初始化点 `src/platform/observability/sentry.ts` 放行",
    file: tmp("apps/web/src/platform/observability/sentry.ts"),
    code: `import { init } from "@sentry/react";\n\nexport const probe = init;\n`,
  },
  {
    label: "壳(mobile) 唯一初始化点 `src/platform/observability/sentry.ts` 放行",
    file: tmp("apps/mobile/src/platform/observability/sentry.ts"),
    code: `import { init } from "@sentry/react-native";\n\nexport const probe = init;\n`,
  },
  {
    label: "packages/observability 自身放行",
    file: tmp("packages/observability/src/__fixtureTmpDoor.ts"),
    code: `import { withSentry } from "@sentry/cloudflare";\n\nexport const probe = withSentry;\n`,
  },
  {
    label: "壳内经 `@sigla/observability/browser` 门消费——不误咬",
    file: tmp("apps/web/src/boot/__fixtureTmpViaDoor.ts"),
    code: `import { reportBoundaryError } from "@sigla/observability/browser";\n\nexport const probe = reportBoundaryError;\n`,
  },
];

const failures = [];
const checks = [];

function record(label, ok, detail) {
  checks.push({ label, ok });
  if (!ok) failures.push(`${label} — ${detail}`);
}

const ruleHits = (byFile, file) =>
  (byFile.get(file) ?? []).filter((m) => m.ruleId === RULE && m.severity === 2);

{
  const byFile = await new FixtureLinter().lint([...POSITIVE_SAMPLES, ...NEGATIVE_SAMPLES]);

  for (const s of POSITIVE_SAMPLES) {
    const hits = ruleHits(byFile, s.file);
    record(`必须报错：${s.label}`, hits.length > 0, `${RULE} 未触发`);
    if (hits.length > 0) {
      record(
        `报错信息必须给修法（点名 ${FIX_NEEDLE}）：${s.label}`,
        hits.every((m) => m.message.includes(FIX_NEEDLE)),
        `message 没提 ${FIX_NEEDLE}：${hits[0].message.slice(0, 80)}`,
      );
    }
  }

  for (const s of NEGATIVE_SAMPLES) {
    const hits = ruleHits(byFile, s.file);
    record(
      `必须零命中：${s.label}`,
      hits.length === 0,
      `误报了：${hits.map((m) => m.message.slice(0, 60)).join(" | ")}`,
    );
  }
}

for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.label}`);

if (failures.length > 0) {
  console.error(
    `\n❌ Sentry SDK 接线闸捕获率异常（${failures.length}/${checks.length} 项失败）：\n`,
  );
  for (const f of failures) console.error(`  ${f}`);
  console.error(
    "\n规则或白名单改动后必须让本探针重新变绿，否则有人能绕开 buildSentryOptions 直接 init SDK，脱敏白名单形同虚设。\n",
  );
  process.exit(1);
}

console.log(
  `\n✅ Sentry SDK 接线闸捕获率 OK：${checks.length}/${checks.length} 项` +
    `（${POSITIVE_SAMPLES.length} 项阳性 × 修法信息 + ${NEGATIVE_SAMPLES.length} 项阴性）。`,
);
