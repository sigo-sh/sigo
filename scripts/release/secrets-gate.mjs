#!/usr/bin/env node
// secrets-gate.mjs — 部署 token 只进托管 runner（ADR-0318 §9 / ADR-0334 §2，ADR-0308 §6 / §7）。
//
//   node scripts/release/secrets-gate.mjs            扫 .github/workflows/*.yml
//   node scripts/release/secrets-gate.mjs --self-test 红绿环 + 真仓库现状（CI fixtures 自动发现）
//
// 规则：`secrets.CLOUDFLARE_API_TOKEN*` 只许出现在 ALLOWED_FILES 里、且所在 job 的 runs-on 是 GitHub 托管镜像
//（ubuntu- / windows- / macos-）。workflow 级 env 引用它 = 红（会进每个 job，包括自建 runner 上的）。
// 自建 runner 与他项目生产库同机，部署 token 绝不落到上面。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { main, ROOT, selfTester } from "./lib.mjs";

/** 允许引用部署 token 的 workflow。deploy-mainnet.yml 是 mainnet 旧部署门，release.yml mainnet 首发走通后删。 */
export const ALLOWED_FILES = new Map([
  ["release.yml", "ADR-0318 §9 发布管线（deploy / deploy-mainnet / rollback-* job）"],
  ["release-drift.yml", "ADR-0318 §9 漂移对账（现读公开探针，不引用；留位给 mainnet 读 CF API）"],
  [
    "deploy-mainnet.yml",
    "mainnet 旧部署门（D1 迁移）；release.yml mainnet 首发走通后删（SIG-85 mainnet 待办）",
  ],
]);

const TOKEN = /secrets\.CLOUDFLARE_API_TOKEN\w*/;
const HOSTED = /^(ubuntu|windows|macos)-/;

/**
 * 纯函数：扫一份 workflow 文本。按缩进切 job（`jobs:` 下两格缩进的键），读每个 job 的 runs-on 与是否引用 token。
 * @returns {string[]} 违规描述
 */
export function scanWorkflow(file, text) {
  const violations = [];
  const lines = text.split("\n");
  const jobsAt = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  const head = jobsAt < 0 ? lines : lines.slice(0, jobsAt);
  const referenced = (chunk) => chunk.some((line) => TOKEN.test(line.replace(/#.*$/, "")));
  if (referenced(head))
    violations.push(`${file}：workflow 级（jobs 之外）引用了部署 token，会进每个 job`);
  if (jobsAt < 0) return violations;

  const jobs = [];
  for (let i = jobsAt + 1; i < lines.length; i++) {
    const key = lines[i].match(/^ {2}([\w-]+):\s*$/);
    if (key) jobs.push({ name: key[1], lines: [] });
    else if (/^\S/.test(lines[i])) break;
    else jobs.at(-1)?.lines.push(lines[i]);
  }
  for (const job of jobs) {
    if (!referenced(job.lines)) continue;
    if (!ALLOWED_FILES.has(file)) {
      violations.push(
        `${file} job ${job.name}：引用部署 token，但 workflow 不在白名单（${[...ALLOWED_FILES.keys()].join(" / ")}）`,
      );
      continue;
    }
    const runsOn =
      job.lines.map((line) => line.match(/^ {4}runs-on:\s*(.+?)\s*$/)?.[1]).find(Boolean) ?? "";
    if (!HOSTED.test(runsOn)) {
      violations.push(
        `${file} job ${job.name}：引用部署 token 的 job 必须跑托管 runner，实际 runs-on: ${runsOn || "（缺）"}`,
      );
    }
  }
  return violations;
}

export function scanRepo(root = ROOT) {
  const dir = path.join(root, ".github/workflows");
  return fs
    .readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .sort()
    .flatMap((f) => scanWorkflow(f, fs.readFileSync(path.join(dir, f), "utf8")));
}

function cli(argv) {
  if (argv[0] === "--self-test") return selfTest();
  const violations = scanRepo();
  if (violations.length > 0) throw new Error(`部署 token 闸：\n  - ${violations.join("\n  - ")}`);
  console.log("✓ 部署 token 只在白名单 workflow 的托管 job 引用");
}

function selfTest() {
  const t = selfTester("release/secrets-gate");
  const wf = (jobs, top = "") => `name: X\n${top}on: push\njobs:\n${jobs}`;
  const hostedJob =
    "  deploy:\n    runs-on: ubuntu-latest\n    env:\n      T: ${{ secrets.CLOUDFLARE_API_TOKEN_TESTNET }}\n";
  const selfJob =
    "  bundle:\n    runs-on: [self-hosted, linux, sigla]\n    env:\n      T: ${{ secrets.CLOUDFLARE_API_TOKEN_TESTNET }}\n";
  const cleanSelf =
    "  bundle:\n    runs-on: [self-hosted, linux, sigla]\n    steps:\n      - run: echo hi\n";
  t.expect(
    "release.yml 托管 job 引用 → 绿",
    scanWorkflow("release.yml", wf(cleanSelf + hostedJob)).length === 0,
  );
  t.expect(
    "release.yml 自建 job 引用 → 红",
    scanWorkflow("release.yml", wf(selfJob)).some((v) => v.includes("托管 runner")),
  );
  t.expect(
    "白名单外 workflow 引用 → 红",
    scanWorkflow("ci.yml", wf(hostedJob)).some((v) => v.includes("不在白名单")),
  );
  t.expect(
    "workflow 级 env 引用 → 红",
    scanWorkflow(
      "release.yml",
      wf(cleanSelf, "env:\n  T: ${{ secrets.CLOUDFLARE_API_TOKEN_MAINNET }}\n"),
    ).some((v) => v.includes("workflow 级")),
  );
  t.expect(
    "注释里提到不算",
    scanWorkflow("ci.yml", wf(`${cleanSelf}      # 不要用 secrets.CLOUDFLARE_API_TOKEN_TESTNET\n`))
      .length === 0,
  );
  t.expect("无引用的普通 workflow 绿", scanWorkflow("ci.yml", wf(cleanSelf)).length === 0);
  const real = scanRepo();
  t.expect(`真仓库无违规：${real.join("；")}`, real.length === 0);
  t.done();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(cli);
