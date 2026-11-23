#!/usr/bin/env node
// ci-react-doctor.mjs — CI 的 react-doctor 闸（ADR-0308 §4 修订 ADR-0020，SIGLA-2503）。
//
//   BASE=<sha> node scripts/ci-react-doctor.mjs
//
// 与本地 `pnpm react-doctor`（scripts/react-doctor.mjs）的区别：
//   - 离线：`--no-telemetry`（不调 score API、不上报）+ `--no-supply-chain`（不做 Socket.dev 联网扫描）。
//     供应链风险由 lockfile 审阅与依赖准入覆盖，不在逐提交 CI 里联网查。
//   - 「分数下降即红」的离线等价：score 只能由托管 API 算，CI 不调。`--scope changed` 的 baseline 模式
//     只报相对 BASE **新增**的诊断，而任何新增诊断都会让分数下降——所以新增 error 或 warning 一律红。
//   - 无 React 源码改动 → 直接绿，不调 react-doctor（避免它在拿不到 diff 时退回全仓扫描、被存量 error 判红）。
//   - fail-closed：报告缺失 / 退回全仓（mode=full）/ baseline 退化 / lint 或 dead-code 没跑成，全部红。
//   - 文件只归最内层 project 判：仓库根本身也是一个 project（vite），会把 apps/mobile 等子 project 的文件再扫一遍，
//     且它的 baseline 快照不带子 project 的 package.json（框架识别不出 RN），子 project 里本就存量的 RN 规则诊断
//     在根 project 下被当成新增。子 project 已用自己的配置 + baseline 判过同一文件，根 project 的那份只是重复计数。
//   - 改名感知：react-doctor 0.7 的 baseline 按 head 路径去 base 取内容，改名 / 搬目录的文件在 base 查无此路径，
//     存量诊断全被当成新增（其源码 computeDiagnosticDelta 注释自认 v1 限制）。有改名时先合成一个「对照基准」
//     提交：merge-base 的树 + 把改名文件的旧内容挂到新路径，再以 `<合成基准>..HEAD` 跑——改名文件按旧内容
//     逐行对照，改名同时新写的行照样报新增；没改名的文件与原口径完全一致。
//
// 纯函数 judgeReport 的红绿环：scripts/ci-plan-fixtures.mjs。
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** react-doctor 自己认的源码后缀（dist SOURCE_FILE_PATTERN），用来预判有没有可扫的改动。 */
const SOURCE_FILE = /\.(tsx?|jsx?|mts|mjs)$/;

/**
 * 解析 `git diff -z --name-status -M --diff-filter=R` 输出为改名对。
 * -z 格式：`R<相似度>\0<旧路径>\0<新路径>\0` 重复。
 * @param {string} output
 * @returns {{ from: string, to: string }[]}
 */
export function parseRenames(output) {
  const fields = output.split("\0");
  const renames = [];
  for (let i = 0; i + 2 < fields.length; i += 3) {
    if (!fields[i].startsWith("R")) break;
    renames.push({ from: fields[i + 1], to: fields[i + 2] });
  }
  return renames;
}

/**
 * 合成「改名感知」的对照基准提交：merge-base 的树里把每个改名文件的旧 blob 挪到新路径。
 * 不碰工作区与真索引（临时 GIT_INDEX_FILE），产物是一个悬空 commit，git gc 自会回收。
 * @param {string} mergeBase
 * @param {{ from: string, to: string }[]} renames
 * @param {{ cwd?: string }} [options] cwd 给红绿环在临时仓库里跑
 */
export function renameAwareBase(mergeBase, renames, { cwd } = {}) {
  const index = path.join(mkdtempSync(path.join(tmpdir(), "react-doctor-index-")), "index");
  // 合成基准提交只在本进程内用；CI runner 没配 git 身份，commit-tree 会报 Author identity unknown，这里给固定身份。
  const env = {
    ...process.env,
    GIT_INDEX_FILE: index,
    GIT_AUTHOR_NAME: "react-doctor",
    GIT_AUTHOR_EMAIL: "react-doctor@localhost",
    GIT_COMMITTER_NAME: "react-doctor",
    GIT_COMMITTER_EMAIL: "react-doctor@localhost",
  };
  const git = (args, input) =>
    execFileSync("git", args, { cwd, encoding: "utf8", env, input }).trim();
  git(["read-tree", mergeBase]);
  const entries = renames.map(({ from, to }) => {
    const [meta] = git(["ls-tree", mergeBase, "--", from]).split("\t");
    const [mode, , blob] = meta.split(" ");
    return { from, to, mode, blob };
  });
  git(
    ["update-index", "--force-remove", "-z", "--stdin"],
    entries.map((e) => `${e.from}\0`).join(""),
  );
  git(
    ["update-index", "--index-info"],
    entries.map((e) => `${e.mode} ${e.blob}\t${e.to}\n`).join(""),
  );
  const tree = git(["write-tree"]);
  return git(["commit-tree", tree, "-p", mergeBase, "-m", "react-doctor rename-aware baseline"]);
}

/**
 * 每个诊断只认它所在文件的最内层 project（目录最长前缀）出的那一份；外层 project 重扫同一文件的诊断丢弃。
 * 报告里 `projects[].diagnostics[].filePath` 相对各自 project 目录。
 * @param {{ projects?: { directory: string, diagnostics?: { filePath: string, severity: string }[] }[] }} report
 * @returns {{ kept: object[], dropped: { errors: number, warnings: number } }}
 */
export function ownedDiagnostics(report) {
  const directories = (report.projects ?? []).map((project) => project.directory);
  const ownerOf = (file) =>
    directories
      .filter((directory) => file.startsWith(`${directory}/`))
      .reduce((best, directory) => (directory.length > best.length ? directory : best), "");
  const kept = [];
  const dropped = { errors: 0, warnings: 0 };
  for (const project of report.projects ?? []) {
    for (const diagnostic of project.diagnostics ?? []) {
      if (ownerOf(`${project.directory}/${diagnostic.filePath}`) === project.directory) {
        kept.push({ ...diagnostic, project: project.directory });
      } else if (diagnostic.severity === "error") dropped.errors += 1;
      else dropped.warnings += 1;
    }
  }
  return { kept, dropped };
}

/**
 * 判 react-doctor `--json` 报告。返回 { red, reasons }。
 * @param {unknown} report
 */
export function judgeReport(report) {
  if (report === null || typeof report !== "object")
    return { red: true, reasons: ["报告缺失或不是对象"] };
  const reasons = [];
  if (report.ok !== true || report.error)
    reasons.push(`react-doctor 自报失败：${JSON.stringify(report.error)}`);
  if (report.mode === "full")
    reasons.push("退回了全仓扫描（基准不可用）：存量问题会冒充增量，判不出这次改动");
  if (report.baselineDegraded) reasons.push("baseline 退化：无法区分新旧问题");
  for (const project of report.projects ?? []) {
    if ((project.skippedChecks ?? []).length > 0)
      reasons.push(`${project.directory}：检查没跑成（${project.skippedChecks.join(", ")}）`);
  }
  const { dropped } = ownedDiagnostics(report);
  const errors = (report.summary?.errorCount ?? 0) - dropped.errors;
  const warnings = (report.summary?.warningCount ?? 0) - dropped.warnings;
  if (errors > 0) reasons.push(`新增 ${errors} 个 error`);
  if (warnings > 0) reasons.push(`新增 ${warnings} 个 warning（分数下降）`);
  return { red: reasons.length > 0, reasons };
}

// ── CLI（IO 段）─────────────────────────────────────────────────────────

function main() {
  const base = process.env.BASE;
  if (!base) {
    console.error("✗ react-doctor：缺 BASE（由 scripts/ci-plan.mjs base 的 doctor-base 给出）");
    process.exit(1);
  }
  const changed = execFileSync(
    "git",
    ["diff", "--name-only", "--diff-filter=ACMR", `${base}...HEAD`],
    {
      encoding: "utf8",
    },
  )
    .split("\n")
    .filter((file) => SOURCE_FILE.test(file));
  if (changed.length === 0) {
    console.log(`✅ react-doctor：相对 ${base.slice(0, 9)} 没有 JS/TS 源码改动，跳过`);
    return;
  }
  console.log(`react-doctor：相对 ${base.slice(0, 9)} 有 ${changed.length} 个源码文件改动`);

  const mergeBase = execFileSync("git", ["merge-base", base, "HEAD"], { encoding: "utf8" }).trim();
  const renames = parseRenames(
    execFileSync(
      "git",
      ["diff", "-z", "--name-status", "-M", "--diff-filter=R", mergeBase, "HEAD"],
      { encoding: "utf8" },
    ),
  );
  // 无改名：沿用 `--base <BASE>`（react-doctor 自取 merge-base）；有改名：两点范围指向合成基准。
  const doctorBase = renames.length === 0 ? base : `${renameAwareBase(mergeBase, renames)}..HEAD`;
  if (renames.length > 0)
    console.log(`react-doctor：${renames.length} 个文件改名 / 搬迁，按旧内容对照（合成基准）`);

  const out = path.join(mkdtempSync(path.join(tmpdir(), "react-doctor-")), "report.json");
  const run = spawnSync(
    "pnpm",
    [
      "exec",
      "react-doctor",
      "--no-telemetry",
      "--no-supply-chain",
      "--scope",
      "changed",
      "--base",
      doctorBase,
      "--yes",
      "--blocking",
      "none",
      "--json",
      "--json-out",
      out,
    ],
    { stdio: "inherit" },
  );
  let report = null;
  try {
    report = JSON.parse(readFileSync(out, "utf8"));
  } catch {
    console.error(`react-doctor 退出码 ${run.status}，没产出 JSON 报告`);
  }

  for (const d of report && typeof report === "object" ? ownedDiagnostics(report).kept : [])
    console.log(
      `${d.severity === "error" ? "✗" : "⚠"} ${path.relative(process.cwd(), path.join(d.project, d.filePath))}:${d.line ?? "?"} ${d.plugin}/${d.rule} — ${d.message}`,
    );

  const { red, reasons } = judgeReport(report);
  if (red) {
    console.error(`\n✗ react-doctor 闸红：\n  ${reasons.join("\n  ")}`);
    console.error(
      "修法：按上面的诊断改；确属误报用 doctor.config.ts 或行内 disable 注明理由（ADR-0020）。",
    );
    process.exit(1);
  }
  const b = report.baseline;
  console.log(
    `\n✅ react-doctor：无新增诊断（扫 ${report.projects.length} 个 project` +
      `${b ? `，修掉 ${b.fixedCount} 个存量` : ""}）`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
