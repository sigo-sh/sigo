#!/usr/bin/env node
// ci-ok.mjs — CI 汇总闸（ADR-0308 §4）：读 `NEEDS_JSON`（= workflow 里的 `toJSON(needs)`），
// 任一依赖 job 的 result 不是 success（failure / cancelled / skipped 都算）即红。
// 例外：`CI_OK_PATH_GATED`（逗号分隔的 job 名）登记的按路径触发 job，result 为 skipped 时放行——
// 改动没碰它盯的路径 = 本次与它无关；只豁免 skipped，真跑了的 failure / cancelled 照样红。
// 部署推进只认 ci-ok（ADR-0308 §6），所以本闸 fail-closed：输入缺失、非法、needs 为空一律红。
// 捕获率红绿环：scripts/ci-ok-fixtures.mjs（在 gates job 里跑）。
const raw = process.env.NEEDS_JSON;

function fail(message) {
  console.error(`✗ ci-ok：${message}`);
  process.exit(1);
}

if (raw === undefined || raw.trim() === "")
  fail("NEEDS_JSON 未设置（workflow 须传 toJSON(needs)）");

let needs;
try {
  needs = JSON.parse(raw);
} catch {
  fail(`NEEDS_JSON 不是合法 JSON：${raw.slice(0, 200)}`);
}

if (needs === null || typeof needs !== "object" || Array.isArray(needs))
  fail("NEEDS_JSON 不是对象");

const entries = Object.entries(needs);
if (entries.length === 0) fail("needs 为空：ci-ok 没有汇总任何 job（needs 被误删？）");

const pathGated = new Set(
  (process.env.CI_OK_PATH_GATED ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);

const bad = [];
for (const [name, info] of entries) {
  const result = info?.result ?? "(缺 result)";
  const skippedByPath = result === "skipped" && pathGated.has(name);
  const ok = result === "success" || skippedByPath;
  console.log(
    `${ok ? "✓" : "✗"} ${name}: ${result}${skippedByPath ? "（按路径未触发，放行）" : ""}`,
  );
  if (!ok) bad.push(`${name}=${result}`);
}

if (bad.length > 0) fail(`${bad.length}/${entries.length} 个依赖未成功：${bad.join(", ")}`);

console.log(`\n✅ ci-ok：${entries.length}/${entries.length} 个依赖 success（或按路径未触发）`);
