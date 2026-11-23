#!/usr/bin/env node
// ci-ok-fixtures.mjs — CI 汇总闸 ci-ok 的**捕获率红绿环**（ADR-0308 §4）。
//
// ci-ok 是部署推进唯一认的信号（ADR-0308 §6）：它一旦退化成恒绿的哑闸（判据写反、漏掉
// cancelled / skipped、needs 为空也放行），红提交就会被部署。本环用 GitHub `toJSON(needs)`
// 的真实形状喂样本，断言每种「非 success」都必须红、全 success 才绿。
// 用法：node scripts/ci-ok-fixtures.mjs
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const failures = [];
const checks = [];

function record(label, ok, detail) {
  checks.push({ label, ok });
  if (!ok) failures.push(`${label} — ${detail}`);
}

/**
 * 以 NEEDS_JSON 跑汇总闸，返回 { red, text }。needs 传 undefined = 不设变量。
 * pathGated = 按路径触发的 job 名单（CI_OK_PATH_GATED），未传 = 不设变量。
 */
function probe(needs, pathGated) {
  const env = { ...process.env };
  delete env.NEEDS_JSON;
  delete env.CI_OK_PATH_GATED;
  if (pathGated !== undefined) env.CI_OK_PATH_GATED = pathGated;
  if (needs !== undefined)
    env.NEEDS_JSON = typeof needs === "string" ? needs : JSON.stringify(needs);
  const r = spawnSync("node", ["scripts/ci-ok.mjs"], { cwd: ROOT, encoding: "utf8", env });
  return { red: r.status !== 0, text: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

/** toJSON(needs) 的真实形状：{ <job>: { result, outputs } }。 */
const job = (result) => ({ result, outputs: {} });

// ── 阴性对照：全部 success → 必须绿 ─────────────────────────────────────
const green = probe({ gates: job("success"), typecheck: job("success") });
record("全部依赖 success → 必须绿", !green.red, `闸红了：\n${green.text}`);

// ── 阳性：每种非 success 结果都必须红，并点名是哪个 job ─────────────────
for (const result of ["failure", "cancelled", "skipped"]) {
  const p = probe({ gates: job("success"), typecheck: job(result) });
  record(
    `一个依赖 ${result} → 必须红并点名`,
    p.red && p.text.includes("typecheck") && p.text.includes(result),
    p.red ? `红了但没点名 typecheck / ${result}：\n${p.text}` : "闸没红（哑闸）",
  );
}

// ── build：未登记按路径，failure / skipped 都必须红 ────────
for (const result of ["failure", "skipped"]) {
  const p = probe({ gates: job("success"), build: job(result) }, "key-vault-rust,workers");
  record(
    `build ${result} → 必须红并点名`,
    p.red && p.text.includes("build"),
    "闸放过了 build 的非 success",
  );
}

// ── 按路径触发的 job（CI_OK_PATH_GATED 登记）：只有 skipped 被豁免 ───────
// 改动没碰到它盯的路径时 job 被 `if:` 跳过 = 本次与它无关，不该把 ci-ok 拉红；
// 但它一旦真跑了，failure / cancelled 照样红；未登记的 job 被跳过仍然红。
const gatedSkip = probe(
  { gates: job("success"), "key-vault-rust": job("skipped") },
  "key-vault-rust, workers",
);
record("登记的按路径 job skipped → 绿", !gatedSkip.red, `闸红了：\n${gatedSkip.text}`);
for (const result of ["failure", "cancelled"]) {
  const p = probe({ gates: job("success"), "key-vault-rust": job(result) }, "key-vault-rust");
  record(
    `登记的按路径 job ${result} → 必须红`,
    p.red && p.text.includes("key-vault-rust"),
    "闸没红：按路径豁免只该放过 skipped",
  );
}
const unlistedSkip = probe(
  { gates: job("skipped"), "key-vault-rust": job("success") },
  "key-vault-rust",
);
record(
  "未登记的 job skipped → 必须红（豁免不外溢）",
  unlistedSkip.red && unlistedSkip.text.includes("gates"),
  "闸放过了未登记 job 的 skipped",
);

// ── 阳性：没有依赖 = 汇总了个寂寞，必须红（needs 被误删时不许静默放行）──
const empty = probe({});
record("needs 为空 → 必须红", empty.red, "闸静默放行了空 needs（fail-open）");

// ── 阳性：输入缺失 / 非法 → 必须红，不许静默放行 ───────────────────────
const missing = probe(undefined);
record("NEEDS_JSON 缺失 → 必须红", missing.red, "闸静默放行了缺失输入（fail-open）");
const garbage = probe("not json");
record("NEEDS_JSON 非法 → 必须红", garbage.red, "闸静默放行了非法输入（fail-open）");

for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.label}`);

if (failures.length > 0) {
  console.error(`\n❌ ci-ok 汇总闸捕获率异常（${failures.length}/${checks.length} 项失败）：\n`);
  for (const f of failures) console.error(`  ${f}`);
  console.error("\n闸对当前输入全绿不等于它还能抓人。改动 ci-ok 的逻辑后必须让本环重新变绿。\n");
  process.exit(1);
}

console.log(
  `\n✅ ci-ok 汇总闸捕获率 OK：${checks.length}/${checks.length} 项（含 1 项阴性对照）。`,
);
