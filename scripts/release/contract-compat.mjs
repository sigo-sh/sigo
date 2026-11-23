#!/usr/bin/env node
// contract-compat.mjs — 契约兼容闸：本提交的契约对「线上还在跑的版本」跑双向兼容（ADR-0319 §5，SIG-79）。
//
//   node scripts/release/contract-compat.mjs --network <testnet|mainnet> [--against <sha,...>]
//   node scripts/release/contract-compat.mjs --self-test
//
// 比较对象（sha 集合，去重、去掉本提交自己）：
//   1. 该网最近一条成功 GitHub Deployment 的 sha（ADR-0318 §1：当前线上的 Worker + web）；
//   2. `packages/client-version/releases.json`（SIG-81 的发布版本表）里该网、仍在支持窗口内的 mobile / desktop 版本 sha
//      （窗口 = 每个平台「最近 2 个发布版本 ∪ 45 天内的版本」，ADR-0319 §6 的「取长」）。文件不存在 = 只用 Deployment。
// 每个 sha 浅取 `contexts/*/src` + `contexts/*/package.json` + `apps/*/src/contract`（Worker 自有路由的契约，如 server 的 ping）
// + `packages/contract-kit`（`git archive`）到 `.cache/contract-compat/<sha>/`，
// 给它们接上 node_modules 软链（旧 contract-kit / 旧 context 的 /contract 解析到旧树，zod 与 observability 用当前仓库的），
// 然后跑 vitest node 套件（packages/contract-kit/src/compat-live/）：旧树各 `/contract` 门的描述符摊成一个集合，
// 与本树的集合做 `compatibilityProblems(old, next)`，任一红 = 闸红。
//
// 删除端点：旧树有、本树没有 = 红。真要下线端点，按 ADR-0319 §5 的顺序——先发一版让窗口内客户端都不再调用，等旧版本滑出
// 窗口 / 线上 Deployment 前进；两步里第一步的「描述符删除」靠 `contract-compat.waivers.json` 的 `removed` 条目放行
// （端点 id + 理由 + 负责票 + 到期日，到期未清即红，欠账不许挂着没人管）。
//
// 🔒 fail-closed：取不到 sha / 解析不了 releases.json / 旧树的契约门加载失败，都红，不静默跳过。
// 唯一的「跳过」是真没有可比对象（新网络从未成功发布过且没有窗口内版本），summary 里明说。
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { latestSuccess } from "./deployments.mjs";
import { argOf, main, requireNetwork, ROOT, selfTester, summary } from "./lib.mjs";

export const WINDOW_RECENT_VERSIONS = 2;
export const WINDOW_DAYS = 45;
export const RELEASES_FILE = "packages/client-version/releases.json";
export const WAIVERS_FILE = "scripts/release/contract-compat.waivers.json";
const CACHE_DIR = path.join(ROOT, ".cache", "contract-compat");
const SHA_RE = /^[0-9a-f]{40}$/;

// ── 纯逻辑 ────────────────────────────────────────────────────────────

/** 宽松 semver 比较（只比数字段；够用于同一平台内的版本排序）。 */
function compareVersions(a, b) {
  const pa = String(a).split(/[.+-]/).map(Number);
  const pb = String(b).split(/[.+-]/).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (Number.isFinite(pa[i]) ? pa[i] : 0) - (Number.isFinite(pb[i]) ? pb[i] : 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * releases.json 里仍在支持窗口内的发布版本。条目 = `{ platform, version, date, sha, network }`
 * （文件可以是数组，或 `{ releases: [...] }`）；每个平台取「最近 2 个版本 ∪ 45 天内的版本」。
 * @param {unknown} file
 * @param {{ network: string, now: Date }} ctx
 * @returns {Array<{ sha: string, label: string }>}
 */
export function windowReleases(file, { network, now }) {
  const entries = Array.isArray(file) ? file : file?.releases;
  if (!Array.isArray(entries)) throw new Error(`${RELEASES_FILE} 须是数组或 { releases: [...] }`);
  const mine = entries.filter((entry) => (entry.network ?? network) === network);
  for (const entry of mine) {
    if (!SHA_RE.test(String(entry.sha ?? "")))
      throw new Error(`${RELEASES_FILE} 有条目 sha 不是 40 位：${JSON.stringify(entry)}`);
    if (!entry.platform || !entry.version || Number.isNaN(Date.parse(entry.date)))
      throw new Error(
        `${RELEASES_FILE} 有条目缺 platform / version / date：${JSON.stringify(entry)}`,
      );
  }
  const cutoff = now.getTime() - WINDOW_DAYS * 24 * 3600 * 1000;
  const picked = [];
  for (const platform of new Set(mine.map((entry) => entry.platform))) {
    const versions = mine
      .filter((entry) => entry.platform === platform)
      .sort((a, b) => compareVersions(b.version, a.version));
    versions.forEach((entry, index) => {
      if (index < WINDOW_RECENT_VERSIONS || Date.parse(entry.date) >= cutoff)
        picked.push({ sha: entry.sha, label: `${platform} ${entry.version}` });
    });
  }
  return picked;
}

/**
 * 合并比较对象：同一 sha 的标签合并，本提交自己不比。
 * @param {{ deploymentSha: string | null, window: Array<{ sha: string, label: string }>, headSha: string }} input
 * @returns {Array<{ sha: string, labels: string[] }>}
 */
export function selectCompareShas({ deploymentSha, window, headSha }) {
  const bySha = new Map();
  const add = (sha, label) => {
    if (sha === headSha) return;
    bySha.set(sha, [...(bySha.get(sha) ?? []), label]);
  };
  if (deploymentSha) add(deploymentSha, "线上 Deployment");
  for (const entry of window) add(entry.sha, entry.label);
  return [...bySha].map(([sha, labels]) => ({ sha, labels }));
}

/**
 * 校验 waivers 文件结构与到期（欠账必须有理由、票、到期日，到期即红）。返回红项。
 * @param {unknown} waivers
 * @param {string} today YYYY-MM-DD（UTC）
 */
export function checkWaivers(waivers, today) {
  const problems = [];
  const removed = waivers?.removed;
  if (!Array.isArray(removed)) return [`${WAIVERS_FILE} 须形如 { "removed": [] }`];
  const breaks = waivers?.breaks ?? [];
  if (!Array.isArray(breaks)) return [`${WAIVERS_FILE} 的 breaks 须是数组`];
  for (const entry of [...removed, ...breaks]) {
    const where = `${WAIVERS_FILE} 的「${entry?.id ?? "?"}」`;
    if (!entry?.id || !entry.reason || !entry.ticket || !entry.until)
      problems.push(`${where} 缺 id / reason / ticket / until`);
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.until) || entry.until < today)
      problems.push(
        `${where} 已到期或日期非法（until=${entry.until}），按 ${entry.ticket} 清掉或续期`,
      );
  }
  for (const entry of breaks)
    if (entry?.contains !== undefined && typeof entry.contains !== "string")
      problems.push(`${WAIVERS_FILE} 的「${entry?.id ?? "?"}」contains 须是字符串`);
  return problems;
}

/**
 * 放行声明过的兼容欠账（ADR-0319 §5 / ADR-0371）：
 * - `removed`：描述符删除；
 * - `breaks`：同一描述符上的其它不兼容项（响应删字段等），按 `id` + 可选 `contains` 文本限定。
 * 其余原样返回。
 */
export function applyWaivers(problems, waivers) {
  const waived = new Set((waivers?.removed ?? []).map((entry) => `${entry.id}：被删除`));
  const breaks = (waivers?.breaks ?? []).map((entry) => ({
    prefix: `${entry.id}：`,
    contains: entry.contains ?? "",
  }));
  return problems.filter(
    (problem) =>
      !waived.has(problem) &&
      !breaks.some((entry) => problem.startsWith(entry.prefix) && problem.includes(entry.contains)),
  );
}

// ── IO ────────────────────────────────────────────────────────────────

function git(...args) {
  return execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** 本地跑时补齐 ghApi 要的环境（CI 里都已有）：GH_TOKEN ← `gh auth token`，GITHUB_REPOSITORY ← origin。 */
function ensureGithubEnv() {
  if (!process.env.GH_TOKEN && !process.env.GITHUB_TOKEN) {
    try {
      process.env.GH_TOKEN = execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
    } catch {
      throw new Error(
        "缺 GH_TOKEN（本地可 `gh auth login`；或用 --against <sha,...> 直接指定比较对象）",
      );
    }
  }
  if (!process.env.GITHUB_REPOSITORY) {
    const url = git("remote", "get-url", "origin").trim();
    // 兼容 SSH 别名主机（git@github.com-xxx:org/repo.git）
    const match = /github\.com[^:/]*[:/]([^/]+\/[^/]+?)(?:\.git)?$/.exec(url);
    if (!match) throw new Error(`解析不了 origin 的仓库名：${url}`);
    process.env.GITHUB_REPOSITORY = match[1];
  }
}

/** 该 sha 上有自有契约（`src/contract`）的 app 目录。 */
function appContractDirsAt(sha) {
  return git("ls-tree", "-d", "--name-only", sha, "apps/")
    .split("\n")
    .filter(Boolean)
    .map((dir) => `${dir}/src/contract`)
    .filter((dir) => {
      try {
        git("cat-file", "-e", `${sha}:${dir}/index.ts`);
        return true;
      } catch {
        return false;
      }
    });
}

/** git archive 的 pathspec 不展开中段通配：先列出该 sha 上的 context 目录，再逐个点名 package.json 与 src。 */
function pathspecsAt(sha) {
  const dirs = git("ls-tree", "-d", "--name-only", sha, "contexts/")
    .split("\n")
    .filter(Boolean)
    .filter((dir) => {
      try {
        git("cat-file", "-e", `${sha}:${dir}/src`);
        return true;
      } catch {
        return false;
      }
    });
  return [
    "packages/contract-kit/package.json",
    "packages/contract-kit/src",
    ...dirs.flatMap((dir) => [`${dir}/package.json`, `${dir}/src`]),
    ...appContractDirsAt(sha),
  ];
}

/** 带 token 的 git：checkout 用了 persist-credentials: false 时，按 sha 浅取也要能认证（只在这条命令里带，不落盘）。 */
function gitAuthed(...args) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (!token) return git(...args);
  const header = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
  return git("-c", `http.https://github.com/.extraheader=${header}`, ...args);
}

/** 浅取一个 sha 的契约相关树到 .cache/contract-compat/<sha>/；返回 root，sha 上还没有 contract-kit 返回 null。 */
function materialize(sha) {
  try {
    git("cat-file", "-e", `${sha}^{commit}`);
  } catch {
    // 浅克隆里没有这个提交：按 sha 单取一层
    gitAuthed("fetch", "--no-tags", "--depth=1", "origin", sha);
  }
  try {
    git("cat-file", "-e", `${sha}:packages/contract-kit/src/index.ts`);
  } catch {
    return null;
  }
  const root = path.join(CACHE_DIR, sha);
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(root, { recursive: true });
  const tar = execFileSync("git", ["archive", sha, "--", ...pathspecsAt(sha)], {
    cwd: ROOT,
    maxBuffer: 256 * 1024 * 1024,
  });
  execFileSync("tar", ["-x", "-C", root], { input: tar });
  linkNodeModules(root);
  return root;
}

/** 旧树的 node_modules：旧 kit / 旧 context 指旧树，zod 与 observability 用当前仓库的（单实例 zod）。 */
function linkNodeModules(root) {
  const scope = path.join(root, "node_modules", "@sigla");
  fs.mkdirSync(scope, { recursive: true });
  const link = (name, target) => fs.symlinkSync(target, path.join(scope, name), "dir");
  link("contract-kit", path.join(root, "packages", "contract-kit"));
  for (const dir of fs.readdirSync(path.join(root, "contexts"))) {
    const pkgFile = path.join(root, "contexts", dir, "package.json");
    if (!fs.existsSync(pkgFile)) continue;
    const name = JSON.parse(fs.readFileSync(pkgFile, "utf8")).name;
    if (name?.startsWith("@sigla/")) link(name.slice("@sigla/".length), path.dirname(pkgFile));
  }
  link("observability", path.join(ROOT, "packages", "observability"));
  fs.symlinkSync(
    path.dirname(
      createRequire(path.join(ROOT, "packages", "contract-kit", "package.json")).resolve(
        "zod/package.json",
      ),
    ),
    path.join(root, "node_modules", "zod"),
    "dir",
  );
}

async function cli(argv) {
  if (argv[0] === "--self-test") return selfTest();
  const network = requireNetwork(argOf(argv, "--network"));
  const head = git("rev-parse", "HEAD").trim();
  const against = argOf(argv, "--against");

  let deploymentSha = null;
  let window = [];
  if (against) {
    window = against.split(",").map((sha) => ({ sha: sha.trim(), label: "--against" }));
    for (const { sha } of window)
      if (!SHA_RE.test(sha)) throw new Error(`--against 的 sha 须 40 位：${sha}`);
  } else {
    ensureGithubEnv();
    deploymentSha = (await latestSuccess(network))?.sha ?? null;
    const releasesPath = path.join(ROOT, RELEASES_FILE);
    if (fs.existsSync(releasesPath))
      window = windowReleases(JSON.parse(fs.readFileSync(releasesPath, "utf8")), {
        network,
        now: new Date(),
      });
  }
  const targets = selectCompareShas({ deploymentSha, window, headSha: head });

  const waivers = JSON.parse(fs.readFileSync(path.join(ROOT, WAIVERS_FILE), "utf8"));
  const waiverProblems = checkWaivers(waivers, new Date().toISOString().slice(0, 10));
  if (waiverProblems.length > 0)
    throw new Error(`waivers 闸：\n  - ${waiverProblems.join("\n  - ")}`);

  const head12 = head.slice(0, 12);
  if (targets.length === 0) {
    summary([
      `### contract-compat（${network}）`,
      "",
      `⏭ 没有可比对象：${network} 无成功 Deployment 且窗口内无发布版本，\`${head12}\` 不比。`,
    ]);
    console.log(`⏭ ${network} 没有可比对象`);
    return;
  }

  const olds = [];
  const skipped = [];
  for (const target of targets) {
    const root = materialize(target.sha);
    if (root) olds.push({ ...target, root });
    else skipped.push(target);
  }
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const manifestPath = path.join(CACHE_DIR, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify({ root: ROOT, olds, waivers }, null, 2));

  console.log(
    `contract-compat（${network}）：${head12} ↔ ${olds.map((o) => `${o.sha.slice(0, 12)}（${o.labels.join(" / ")}）`).join("、") || "—"}`,
  );
  const run = spawnSync(
    "pnpm",
    ["--filter", "@sigla/contract-kit", "exec", "vitest", "run", "src/compat-live"],
    {
      cwd: ROOT,
      stdio: "inherit",
      env: { ...process.env, CONTRACT_COMPAT_MANIFEST: manifestPath },
    },
  );
  const ok = run.status === 0;
  summary([
    `### contract-compat（${network}）：${ok ? "✅ 兼容" : "❌ 不兼容"}`,
    "",
    `本提交 \`${head12}\` 对比：`,
    ...olds.map((o) => `- \`${o.sha.slice(0, 12)}\`（${o.labels.join(" / ")}）`),
    ...skipped.map(
      (o) =>
        `- \`${o.sha.slice(0, 12)}\`（${o.labels.join(" / ")}）：该提交还没有 contract-kit，跳过`,
    ),
    ...(ok
      ? []
      : [
          "",
          "修法（ADR-0319 §5 / ADR-0371）：",
          "- 加字段 / 加可选入参：改回兼容形状即可；",
          "- 删字段 / 删端点 / 其它破坏性变更：走 `/v2` 并存（ADR-0319 §3），或在 " +
            `${WAIVERS_FILE} 的 \`removed\` / \`breaks\` 声明（须带 reason / ticket / until）；`,
          "- 不许加空数组兼容层或关闸。",
        ]),
  ]);
  if (!ok) process.exit(1);
}

function selfTest() {
  const t = selfTester("release/contract-compat");
  const sha = (c) => c.repeat(40);
  const now = new Date("2026-11-20T00:00:00Z");
  const entry = (platform, version, date, c) => ({
    platform,
    version,
    date,
    sha: sha(c),
    network: "testnet",
  });

  // 窗口：每平台最近 2 个 ∪ 45 天内
  const releases = [
    entry("ios", "1.0.0", "2026-08-01", "a"), // 老、第 4
    entry("ios", "1.1.0", "2026-09-01", "b"), // 老、第 3
    entry("ios", "1.2.0", "2026-10-01", "c"), // 第 2
    entry("ios", "1.3.0", "2026-11-10", "d"), // 第 1
    entry("desktop", "0.9.0", "2026-11-15", "e"), // 只一个版本
    { ...entry("ios", "2.0.0", "2026-11-19", "f"), network: "mainnet" },
  ];
  const picked = windowReleases(releases, { network: "testnet", now }).map((p) => p.label);
  t.expect("取每平台最近 2 个版本", picked.includes("ios 1.3.0") && picked.includes("ios 1.2.0"));
  t.expect("窗口外的老版本不取", !picked.includes("ios 1.0.0") && !picked.includes("ios 1.1.0"));
  t.expect("单版本平台照取", picked.includes("desktop 0.9.0"));
  t.expect("别的网络的版本不取", !picked.includes("ios 2.0.0"));
  const recentLong = [
    entry("ios", "1.0.0", "2026-11-18", "a"),
    entry("ios", "1.1.0", "2026-11-19", "b"),
    entry("ios", "1.2.0", "2026-11-19", "c"),
  ];
  t.expect(
    "45 天内的都留（取长）",
    windowReleases(recentLong, { network: "testnet", now }).length === 3,
  );
  t.throws("坏 sha 红（fail-closed）", () =>
    windowReleases([{ ...entry("ios", "1.0.0", "2026-11-01", "a"), sha: "abc" }], {
      network: "testnet",
      now,
    }),
  );
  t.throws("坏结构红", () => windowReleases({ nope: 1 }, { network: "testnet", now }));

  // 合并 / 去自己
  const sel = selectCompareShas({
    deploymentSha: sha("a"),
    window: [
      { sha: sha("a"), label: "ios 1.0.0" },
      { sha: sha("b"), label: "ios 1.1.0" },
      { sha: sha("9"), label: "ios 1.2.0" },
    ],
    headSha: sha("9"),
  });
  t.expect("同 sha 标签合并", sel.find((s) => s.sha === sha("a"))?.labels.length === 2);
  t.expect("本提交自己不比", sel.every((s) => s.sha !== sha("9")) && sel.length === 2);
  t.expect(
    "无 Deployment 也能只比窗口",
    selectCompareShas({
      deploymentSha: null,
      window: [{ sha: sha("b"), label: "x" }],
      headSha: sha("9"),
    }).length === 1,
  );

  // waivers
  const problems = ["GET /api/user/v1/old：被删除", "GET /api/user/v1/keep：被删除", "x：别的问题"];
  const valid = {
    removed: [{ id: "GET /api/user/v1/old", reason: "r", ticket: "SIG-1", until: "2026-12-01" }],
  };
  t.expect("waiver 只放行对应的删除", applyWaivers(problems, valid).length === 2);
  t.expect("waiver 不放行非删除问题", applyWaivers(problems, valid).includes("x：别的问题"));
  t.expect("waiver 有效无红项", checkWaivers(valid, "2026-11-20").length === 0);
  t.expect("waiver 到期红", checkWaivers(valid, "2026-12-02").length === 1);
  t.expect(
    "waiver 缺字段红",
    checkWaivers({ removed: [{ id: "a", reason: "r", until: "2026-12-01" }] }, "2026-11-20")
      .length === 1,
  );
  t.expect("waiver 结构错红", checkWaivers({}, "2026-11-20").length === 1);
  const declaredBreak = {
    removed: [],
    breaks: [
      {
        id: "GET /api/user/v1/keep",
        contains: "旧 response schema 拒",
        reason: "r",
        ticket: "SIG-1",
        until: "2026-12-01",
      },
    ],
  };
  const breakProblems = [
    "GET /api/user/v1/keep：新响应样例「x」被旧 response schema 拒",
    "GET /api/user/v1/keep：被删除",
    "GET /api/user/v1/other：新响应样例「x」被旧 response schema 拒",
  ];
  t.expect(
    "breaks 只放行同描述符且命中 contains 的问题",
    applyWaivers(breakProblems, declaredBreak).length === 2,
  );
  t.expect("breaks 有效无红项", checkWaivers(declaredBreak, "2026-11-20").length === 0);
  t.expect("breaks 到期红", checkWaivers(declaredBreak, "2026-12-02").length === 1);
  t.done();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(cli);
