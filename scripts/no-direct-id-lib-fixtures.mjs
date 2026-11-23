#!/usr/bin/env node
// no-direct-id-lib-fixtures.mjs — ID 生成库单门闸的**捕获率红绿环**（SIGLA-1931）。
//
// 分工照 scripts/wallet-custody-fixtures.mjs 那套：
//   - arch-glob-coverage 守「规则**指着**东西」（ID_LIB_GATE_FILES 没变成空集）
//   - 本探针守「规则**咬得动**」（造违规必红、白名单内必绿、相对路径不误咬）
// glob 命中一堆文件但 AST 匹配写错 / 白名单判反了，前者照样全绿。
//
// 设计约束：
//   ① **阳性样本铺满四桶**（apps/web · apps/mobile 的 src 与 expo-router 桶 · apps/server / apps/bot 的 Worker 面
//      · contexts · packages 非 kernel）。只在一桶造样本，谁把白名单放宽成 `"packages/"` 这个环照样绿。
//   ② **阳性样本覆盖多种 import 形状**（静态 / 类型 / 子路径 / 动态 / require / export-from）+ 四个被禁库各至少一次。
//   ③ **阴性对照一真一造**：真 = kernel 的 `src/id/ulid.ts`（零第三方 import，闸不该在它上面冒任何东西）；
//      造 = kernel 目录里 import `ulid` 的临时样本（白名单放行）+ contexts 里相对路径 `./ulid` / 消费 `newUlid()`
//      的合规样本（规则按包根名判，不许把相对路径或 kernel 门误咬）。
//   ④ **报错信息必须给修法**（AC）：断言 message 点名 `newUlid()`。
//
// 样本必须落在真实路径下（规则按路径判白名单）：虚拟路径进程内 lint，不落盘
// （scripts/lib/eslint-fixture-linter.mjs）。
// 全仓零存量由 `pnpm lint:repo`（error 级、无 baseline）担保，本环不再重扫全仓。
// 用法：node scripts/no-direct-id-lib-fixtures.mjs
import path from "node:path";

import { FixtureLinter, ROOT } from "./lib/eslint-fixture-linter.mjs";

const RULE = "no-direct-id-lib/no-direct-id-lib";
const FIX_NEEDLE = "newUlid()";

const tmp = (rel) => path.join(ROOT, rel);

/** 阳性样本：每个都必须被 RULE 咬到，且 message 带修法。 */
const POSITIVE_SAMPLES = [
  {
    label: "内核(contexts domain) 静态 import `ulid`",
    file: tmp("contexts/account/src/domain/__fixtureTmpIdLibUlid.ts"),
    code: `import { ulid } from "ulid";\n\nexport const probe = (): string => ulid();\n`,
  },
  {
    label: "内核(contexts application) 子路径 `uuid/v4`",
    file: tmp("contexts/account/src/application/__fixtureTmpIdLibUuidSubpath.ts"),
    code: `import v4 from "uuid/v4";\n\nexport const probe = (): string => v4();\n`,
  },
  {
    label: '内核(contexts 测试) `import { v4 } from "uuid"`——测试不豁免',
    file: tmp("contexts/account/src/domain/__fixtureTmpIdLibUuid.test.ts"),
    code: `import { v4 } from "uuid";\n\nexport const probe = v4();\n`,
  },
  {
    label: '壳(web) 类型 import `import type { UUIDTypes } from "uuid"`',
    file: tmp("apps/web/src/account/__fixtureTmpIdLibTypeOnly.ts"),
    code: `import type { UUIDTypes } from "uuid";\n\nexport type Probe = UUIDTypes;\n`,
  },
  {
    label: '壳(web) 动态 `await import("nanoid")`',
    file: tmp("apps/web/src/account/__fixtureTmpIdLibDynamic.ts"),
    code: `export async function probe(): Promise<string> {\n  const { nanoid } = await import("nanoid");\n  return nanoid();\n}\n`,
  },
  {
    label: "壳(mobile src) `ulidx`",
    file: tmp("apps/mobile/src/platform/__fixtureTmpIdLibUlidx.ts"),
    code: `import { ulid } from "ulidx";\n\nexport const probe = (): string => ulid();\n`,
  },
  {
    label: "壳(mobile expo-router 桶) `nanoid/non-secure` 子路径",
    file: tmp("apps/mobile/app/__fixtureTmpIdLibRoute.ts"),
    code: `import { nanoid } from "nanoid/non-secure";\n\nexport const probe = (): string => nanoid();\n`,
  },
  {
    label: 'Worker(server) `require("uuid")`',
    file: tmp("apps/server/src/platform/__fixtureTmpIdLibRequire.ts"),
    code: `// eslint-disable-next-line @typescript-eslint/no-require-imports\nconst uuid = require("uuid") as { v4(): string };\n\nexport const probe = (): string => uuid.v4();\n`,
  },
  {
    label: 'Worker(bot) export-from `export { ulid } from "ulid"`',
    file: tmp("apps/bot/src/platform/__fixtureTmpIdLibReexport.ts"),
    code: `export { ulid } from "ulid";\n`,
  },
  {
    label: '横向包(packages 非 kernel) `export * from "nanoid"`',
    file: tmp("packages/uikit/src/__fixtureTmpIdLibStar.ts"),
    code: `export * from "nanoid";\n`,
  },
];

/** 造出来的阴性样本：必须零命中。 */
const NEGATIVE_SAMPLES = [
  {
    label: "kernel 自身 import `ulid`（白名单放行——将来包一层第三方实现只能包在这里）",
    file: tmp("packages/shared-kernel/src/id/__fixtureTmpKernelWrap.ts"),
    code: `import { ulid } from "ulid";\n\nexport const probe = (): string => ulid();\n`,
  },
  {
    label:
      "内核(contexts) 相对路径 `./__fixtureTmpUlidLocal` 与消费 kernel `newUlid()`——按包根名判，不误咬",
    file: tmp("contexts/account/src/domain/__fixtureTmpIdLibClean.ts"),
    code:
      `import { newUlid } from "@sigla/shared-kernel";\n\n` +
      `import { helper } from "./__fixtureTmpUlidLocal";\n\n` +
      `export const probe = (): string => newUlid() + helper;\n`,
  },
  {
    // 上一条的相对目标：名字含 ulid 的**本地**模块（临时前缀，绝不与真文件撞名——cleanup 会删它）。
    label: "内核(contexts) 文件名含 ulid 的本地模块自身",
    file: tmp("contexts/account/src/domain/__fixtureTmpUlidLocal.ts"),
    code: `export const helper = "local";\n`,
  },
];

// 真实阴性对照：kernel 的实现文件，零第三方 import。
const REAL_CLEAN = tmp("packages/shared-kernel/src/id/ulid.ts");

const failures = [];
const checks = [];

function record(label, ok, detail) {
  checks.push({ label, ok });
  if (!ok) failures.push(`${label} — ${detail}`);
}

const ruleHits = (byFile, file) =>
  (byFile.get(file) ?? []).filter((m) => m.ruleId === RULE && m.severity === 2);

{
  const byFile = await new FixtureLinter().lint([
    ...POSITIVE_SAMPLES,
    ...NEGATIVE_SAMPLES,
    REAL_CLEAN,
  ]);

  // ── 阳性：每个样本都必须被咬到，且报错信息给出修法 ────────────────────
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

  // ── 阴性：造的合规 / 白名单样本 + 真实实现文件必须零命中 ────────────────
  for (const s of NEGATIVE_SAMPLES) {
    const hits = ruleHits(byFile, s.file);
    record(
      `必须零命中：${s.label}`,
      hits.length === 0,
      `误报了：${hits.map((m) => m.message.slice(0, 60)).join(" | ")}`,
    );
  }
  const realHits = ruleHits(byFile, REAL_CLEAN);
  record(
    "真实实现文件 packages/shared-kernel/src/id/ulid.ts 必须零命中",
    realHits.length === 0,
    `误报了：${realHits.map((m) => m.message.slice(0, 60)).join(" | ")}`,
  );
}

for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.label}`);

if (failures.length > 0) {
  console.error(`\n❌ ID 生成库单门闸捕获率异常（${failures.length}/${checks.length} 项失败）：\n`);
  for (const f of failures) console.error(`  ${f}`);
  console.error(
    "\n闸「指着东西」（arch-glob-coverage 绿）不等于「咬得动」。\n" +
      "规则或白名单改动后必须让本探针重新变绿，否则 SIGLA-1926 收口的「ID 只从 newUlid() 取」会悄悄长回来。\n",
  );
  process.exit(1);
}

console.log(
  `\n✅ ID 生成库单门闸捕获率 OK：${checks.length}/${checks.length} 项` +
    `（${POSITIVE_SAMPLES.length} 项阳性 × 修法信息 + ${NEGATIVE_SAMPLES.length} 项造的阴性 + 1 项真实文件阴性）。`,
);
