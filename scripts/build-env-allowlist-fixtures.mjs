#!/usr/bin/env node
// build-env-allowlist-fixtures.mjs — 构建期 env 双白名单闸的**捕获率红绿环**。
//
// 同 arch-rule-fixtures.mjs 的分工：那边守目录纪律规则「咬得动」，这边守 build-env-allowlist
// 「咬得动」。闸对当前仓库全绿不等于它还能抓人——真相源被改名、正则失配、判据写反，
// 都会让它变成一道恒绿的哑闸，而哑闸和没有闸的区别只有出事那天才看得见。
//
// 样本从**真实的两份配置**派生（改一行、不凭空捏），跑完即清。
// 用法：node scripts/build-env-allowlist-fixtures.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REAL_VITE = path.join(ROOT, "apps/web/vite.config.mts");
const REAL_TURBO = path.join(ROOT, "turbo.json");

const viteSrc = fs.readFileSync(REAL_VITE, "utf8");
const turboJson = JSON.parse(fs.readFileSync(REAL_TURBO, "utf8"));

const failures = [];
const checks = [];

function record(label, ok, detail) {
  checks.push({ label, ok });
  if (!ok) failures.push(`${label} — ${detail}`);
}

/** 跑闸，返回 { red, text }。 */
function probe({ vite, turbo, releaseEnv }) {
  const args = ["scripts/build-env-allowlist.mjs"];
  if (vite) args.push(`--vite=${vite}`);
  if (turbo) args.push(`--turbo=${turbo}`);
  if (releaseEnv) args.push(`--release-env=${releaseEnv}`);
  try {
    const out = execFileSync("node", args, { cwd: ROOT, encoding: "utf8", stdio: "pipe" });
    return { red: false, text: out };
  } catch (e) {
    return { red: true, text: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sigla-build-env-"));

/** 落一份样本文件，返回路径。 */
function write(name, content) {
  const p = path.join(tmp, name);
  fs.writeFileSync(p, content);
  return p;
}

/** 派生 turbo 样本：改 build task 的 env 数组。 */
function turboWith(envArray) {
  const clone = structuredClone(turboJson);
  clone.tasks.build.env = envArray;
  return JSON.stringify(clone, null, 2);
}

const PROBE_VAR = "FIXTURE_PROBE_VAR";
const baseEnv = turboJson.tasks.build.env;

try {
  // ── 阳性 1：vite 新增变量、turbo 没跟上（本闸存在的唯一理由）────────────
  const viteWithProbe = write(
    "vite.with-probe.mts",
    viteSrc.replace(
      "const ENV_WHITELIST = new Set([",
      `const ENV_WHITELIST = new Set([\n  "${PROBE_VAR}",`,
    ),
  );
  const turboBase = write("turbo.base.json", turboWith(baseEnv));
  const a = probe({ vite: viteWithProbe, turbo: turboBase });
  record(
    "vite 加了 turbo 没加 → 必须红",
    a.red && a.text.includes(PROBE_VAR),
    a.red ? "红了但没点名该变量" : "闸没红（哑闸）",
  );

  // ── 阴性对照：同一个变量两边都加 → 必须绿（防判据写反把合规也咬了）────
  const turboWithProbe = write("turbo.with-probe.json", turboWith([...baseEnv, PROBE_VAR]));
  const b = probe({ vite: viteWithProbe, turbo: turboWithProbe });
  record("两边都加 → 必须绿", !b.red, `误报了：\n${b.text}`);

  // ── 阳性 2：陈旧豁免（豁免名单指着一个 vite 已删的变量）──────────────
  const viteWithoutFaucet = write("vite.no-faucet.mts", viteSrc.replace(/^\s*"FAUCET",\n/m, ""));
  const c = probe({ vite: viteWithoutFaucet, turbo: turboBase });
  record(
    "豁免名单陈旧 → 必须红",
    c.red && c.text.includes("FAUCET"),
    c.red ? "红了但没点名 FAUCET" : "闸没红（豁免名单会烂掉没人知道）",
  );

  // ── 阳性 3：vite 的 SIGLA_PUBLIC_ 前缀入口没有 turbo 通配声明 ────────────
  // code-review 抓出来的洞：闸原先只建模 vite 那个 `||` 的左半边，右半边（前缀入口）
  // 全程不设防——一个 SIGLA_PUBLIC_FOO 会被 vite define、被 turbo 剥掉，而闸绿。
  const turboNoWildcard = write(
    "turbo.no-wildcard.json",
    turboWith(baseEnv.filter((e) => e !== "SIGLA_PUBLIC_*")),
  );
  const p = probe({ turbo: turboNoWildcard });
  record(
    "前缀入口无 turbo 通配声明 → 必须红",
    p.red && p.text.includes("SIGLA_PUBLIC_*"),
    p.red ? "红了但没点名通配声明" : "闸没红（前缀入口是不设防的第二道门）",
  );

  // ── 阳性 4：真相源被改名 → 必须响亮失败，不许静默放行 ────────────────
  // 这条封的是最阴的失效模式：ENV_WHITELIST 被重构改名后正则失配，闸退化成恒绿。
  const viteRenamed = write(
    "vite.renamed.mts",
    viteSrc.replace("const ENV_WHITELIST = new Set([", "const PUBLIC_ENV_KEYS = new Set(["),
  );
  const d = probe({ vite: viteRenamed, turbo: turboBase });
  record(
    "真相源被改名 → 必须红（不许静默放行）",
    d.red && d.text.includes("ENV_WHITELIST"),
    d.red ? "红了但没说清是真相源失效" : "闸静默放行了（fail-open，最危险的形态）",
  );
  // ── 阳性 5：发布构建变量文件（apps/web/release-env）里的键 turbo 不放行 ───────
  const releaseEnvDir = path.join(tmp, "release-env");
  fs.mkdirSync(releaseEnvDir);
  fs.writeFileSync(
    path.join(releaseEnvDir, "testnet.json"),
    JSON.stringify({ $comment: "x", [PROBE_VAR]: "1", NETWORK: "testnet" }),
  );
  const r = probe({ releaseEnv: releaseEnvDir });
  record(
    "release-env 的键 turbo 不放行 → 必须红",
    r.red && r.text.includes(PROBE_VAR) && !r.text.includes("testnet.json: NETWORK"),
    r.red ? "红了但没点名该变量（或误伤已放行的 NETWORK）" : "闸没红（发布构建会静默丢变量）",
  );
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// 清理后跑真实配置必须绿——否则说明样本污染了工作树。
const real = probe({});
record("清理后对真实配置必须绿", !real.red, `真实配置红了：\n${real.text}`);

for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.label}`);

if (failures.length > 0) {
  console.error(
    `\n❌ 构建期 env 双白名单闸捕获率异常（${failures.length}/${checks.length} 项失败）：\n`,
  );
  for (const f of failures) console.error(`  ${f}`);
  console.error("\n闸对当前仓库全绿不等于它还能抓人。改动闸的逻辑后必须让本环重新变绿。\n");
  process.exit(1);
}

console.log(
  `\n✅ 构建期 env 双白名单闸捕获率 OK：${checks.length}/${checks.length} 项（含 1 项阴性对照）。`,
);
