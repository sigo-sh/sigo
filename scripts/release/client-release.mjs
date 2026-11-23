#!/usr/bin/env node
// client-release.mjs — 往 `packages/client-version/releases.json` 追加一条商店 / 桌面发布记录（ADR-0319 §6，SIG-81）。
//
//   node scripts/release/client-release.mjs append --platform <ios|android|desktop> --version <x.y.z> \
//     --network <testnet|mainnet> --sha <40 位> [--date YYYY-MM-DD]
//   node scripts/release/client-release.mjs check --platform … --version … --network …   # 只读：看这版登记过几次（不拦出包）
//   node scripts/release/client-release.mjs --self-test
//
// 调用方：mobile `ship:build`（出包成功后 append）、desktop-release workflow（发布成功后 append 并开 PR）。
// 同网同平台同版本可有多条（ADR-0368：版本号默认复用，每次出包一条台账，靠 sha / date 区分）。记录用来：
//   - `policy.json` 的支持窗口闸（`@sigla/client-version` 的 `checkPolicyWindow`，包内测试对仓库真文件跑）；
//   - 契约兼容闸取「支持窗口内客户端版本」的 sha（scripts/release/contract-compat.mjs 的 `windowReleases`）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const RELEASES_PATH = path.join(ROOT, "packages/client-version/releases.json");

const PLATFORMS = new Set(["ios", "android", "desktop"]);
const NETWORKS = new Set(["testnet", "mainnet"]);
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 校验入参，返回红项（空 = 合法）。
 * @param {{ platform?: string, version?: string, network?: string, sha?: string, date?: string }} entry
 * @param {{ requireSha: boolean }} options
 */
export function entryProblems(entry, { requireSha }) {
  const problems = [];
  if (!PLATFORMS.has(entry.platform ?? ""))
    problems.push("--platform 须是 ios / android / desktop");
  if (!SEMVER_RE.test(entry.version ?? "")) problems.push("--version 须是 x.y.z（不带预发布后缀）");
  if (!NETWORKS.has(entry.network ?? "")) problems.push("--network 须是 testnet / mainnet");
  if (requireSha && !SHA_RE.test(entry.sha ?? "")) problems.push("--sha 须是 40 位小写 hex");
  if (requireSha && !DATE_RE.test(entry.date ?? "")) problems.push("--date 须是 YYYY-MM-DD");
  return problems;
}

/**
 * 追加（纯函数）：同版本可重复追加（ADR-0368，每次出包一条）。字段顺序与 contract-compat / `parseClientReleases` 读的形状一致。
 * @param {{ releases: Array<Record<string, string>> }} file
 * @param {{ platform: string, version: string, network: string, sha: string, date: string }} entry
 */
export function appendRelease(file, entry) {
  if (!Array.isArray(file?.releases)) throw new Error("releases.json 须形如 { releases: [...] }");
  const { platform, version, date, sha, network } = entry;
  return { ...file, releases: [...file.releases, { platform, version, date, sha, network }] };
}

function argOf(argv, name) {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
}

function readFile() {
  return JSON.parse(fs.readFileSync(RELEASES_PATH, "utf8"));
}

function main(argv) {
  const command = argv[0];
  const entry = {
    platform: argOf(argv, "--platform"),
    version: argOf(argv, "--version"),
    network: argOf(argv, "--network"),
    sha: argOf(argv, "--sha"),
    date: argOf(argv, "--date") ?? new Date().toISOString().slice(0, 10),
  };
  if (command !== "append" && command !== "check") {
    console.error(
      "用法：client-release.mjs <append|check> --platform … --version … --network … [--sha …]",
    );
    process.exit(2);
  }
  const problems = entryProblems(entry, { requireSha: command === "append" });
  if (problems.length > 0) {
    console.error(`✖ ${problems.join("\n  ")}`);
    process.exit(2);
  }
  const file = readFile();
  if (command === "check") {
    const count = file.releases.filter(
      (r) =>
        r.platform === entry.platform && r.version === entry.version && r.network === entry.network,
    ).length;
    console.log(
      count === 0
        ? `✓ ${entry.network}/${entry.platform}/${entry.version} 未登记（首次出这版）`
        : `✓ ${entry.network}/${entry.platform}/${entry.version} 已登记 ${count} 条（版本号复用，ADR-0368）`,
    );
    return;
  }
  fs.writeFileSync(RELEASES_PATH, `${JSON.stringify(appendRelease(file, entry), null, 2)}\n`);
  console.log(
    `✓ 已登记 ${entry.network}/${entry.platform}/${entry.version} @ ${entry.sha.slice(0, 12)}`,
  );
}

function selfTest() {
  let failed = 0;
  const expect = (label, ok) => {
    if (!ok) failed += 1;
    console.log(`${ok ? "✓" : "✖"} ${label}`);
  };
  const entry = {
    platform: "ios",
    version: "1.1.0",
    network: "testnet",
    sha: "a".repeat(40),
    date: "2026-11-21",
  };
  const once = appendRelease({ releases: [] }, entry);
  expect("追加一条", once.releases.length === 1 && once.releases[0].sha === entry.sha);
  const twice = appendRelease(once, { ...entry, sha: "b".repeat(40) });
  expect("同网同平台同版本再追加 = 允许（复用版本号，ADR-0368）", twice.releases.length === 2);
  expect(
    "另一网同版本可以",
    appendRelease(once, { ...entry, network: "mainnet" }).releases.length === 2,
  );
  expect("入参合法无红", entryProblems(entry, { requireSha: true }).length === 0);
  expect(
    "预发布后缀 / 短 sha 都红",
    entryProblems({ ...entry, version: "1.1.0-beta", sha: "abc" }, { requireSha: true }).length ===
      2,
  );
  expect(
    "check 不要 sha",
    entryProblems({ ...entry, sha: undefined }, { requireSha: false }).length === 0,
  );
  expect("仓库里的 releases.json 可读", Array.isArray(readFile().releases));
  if (failed > 0) process.exit(1);
  console.log("✓ release/client-release --self-test 全符");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--self-test")) selfTest();
  else main(process.argv.slice(2));
}
