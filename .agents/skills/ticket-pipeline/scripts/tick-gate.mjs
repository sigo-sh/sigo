#!/usr/bin/env node
// 第 5 步合入闸：本地 `pnpm check` 绿之后，给父票与本次随分支合入的子票勾上合入闸 AC（「pnpm check 绿」「CI ci-ok 绿」），
// 并在每张勾过的票上留一条评论记下跑在哪个 sha 上。
//
//   tick-gate.mjs <SIG-PARENT> <sha>
//
// 合入闸 AC 为什么不归子票：见 acceptance.mjs 头注释。只勾合入闸行，其余 AC 逐字不动；
// 没有合入闸行、或已全勾的票跳过，重跑幂等（不重复发评论）。
// 只认 SIG-<n>：Linear 存量流水线（SIGLA-<n>）手动勾。
//
// 两道前置核对（SIG-53 复盘：曾在 fixtures 还红的提交上勾、也给 blocked 子票勾过）：
//   1. <sha> 上本地 `pnpm check` 整份清单全绿——读 check.mjs 落的 latest.json 自证，不信调用方（check-record.mjs）
//   2. 只勾随本分支合入的子票——状态文件里不是 done、或 tracker 上 blocked / backlog / cancelled 的跳过（gateTargets）
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { judgeCheckRecord, readLatestCheckRecord } from "../../../../scripts/check-record.mjs";
import { multicaJson, multicaRun, trackerOf } from "../../../../scripts/multica-cli.mjs";
import { tickAcceptance } from "./acceptance.mjs";
import { gateTargets } from "./pipeline.mjs";
import { trackerFor } from "./tracker.mjs";

const [parent, sha] = process.argv.slice(2);
if (trackerOf(parent) !== "multica" || !/^[0-9a-f]{7,40}$/.test(sha ?? "")) {
  process.stderr.write(
    "用法：tick-gate.mjs <SIG-PARENT> <本地 pnpm check 绿的 sha>（只收 Multica 票）\n",
  );
  process.exit(2);
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const root = git("rev-parse", "--show-toplevel");
const tree = git("rev-parse", `${sha}^{tree}`);
const notGreen = judgeCheckRecord(readLatestCheckRecord(root), sha, tree);
if (notGreen) {
  process.stderr.write(`✗ 不勾合入闸 AC：${notGreen}\n`);
  process.exit(1);
}

const stateFile = path.join(
  path.resolve(git("rev-parse", "--git-dir")),
  "ticket-pipeline",
  `${parent}.json`,
);
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : null;

const issues = [
  parent,
  ...trackerFor(parent)
    .fetchParent(parent)
    .children.map((c) => c.id),
].map((id) => ({ id, raw: multicaJson(["issue", "get", id]) }));
const { targets, skipped } = gateTargets({
  parent,
  issues: issues.map(({ id, raw }) => ({ id, status: raw.status })),
  state,
});
for (const { id, reason } of skipped) process.stdout.write(`- ${id}：${reason}，跳过\n`);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tick-gate-"));
const note = path.join(dir, "note.md");
fs.writeFileSync(
  note,
  `合入闸：本地 \`pnpm check\` 在 ${sha} 上全绿（ticket-pipeline 第 5 步），勾上合入闸 AC。\n`,
);

for (const { id, raw } of issues.filter(({ id }) => targets.includes(id))) {
  const { description, ticked } = tickAcceptance(raw.description ?? "", { only: "gate" });
  if (ticked === 0) {
    process.stdout.write(`- ${id}：无未勾的合入闸 AC，跳过\n`);
    continue;
  }
  const file = path.join(dir, `${id}.md`);
  fs.writeFileSync(file, description);
  multicaRun(["issue", "update", id, "--description-file", file, "--allow-external-file"]);
  multicaRun(["issue", "comment", "add", id, "--content-file", note, "--allow-external-file"]);
  process.stdout.write(`✓ ${id}：勾上 ${ticked} 条合入闸 AC\n`);
}
