#!/usr/bin/env node
// 收尾核对：子 session 说「做完了」之后，编排者自己核，不信它的自述。
//
//   audit.mjs <ID>              五项：有提交 · 工作区干净 · AC 全勾 · 有证据 comment · tracker 状态 Done（in_review 记 ⚠）
//                               提交改了壳的界面文件时加第六项：证据 comment 带截图 / 录像路径
//   audit.mjs <ID> --git-only   只核提交与工作区（统一 review 的修复轮用，ID 传父票号）
//
// 「提交」= 标题带票号的非 merge 提交（commits.mjs）；「证据 comment」= 正文含其中某个提交短 sha 的 comment；
// 「AC」只数 AC 小节（标题含 Acceptance / 验收 / AC）下的复选框，找不到该小节才退回数全文。
// 判定是 audit-report.mjs 的纯函数；tracker 读取只经 tracker.mjs。
// 全过退出 0；有缺项退出 1，并打印该补发的单行指令（措辞见 references/audit.md）。
// 末尾打印证据 comment 里「偏差 / 未覆盖 / 遗留」小节，供编排者转给下游票。
import { execFileSync } from "node:child_process";

import { auditReport, isUiFile } from "./audit-report.mjs";
import { ticketCommits } from "./commits.mjs";
import { trackerFor } from "./tracker.mjs";

const sh = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();
const id = process.argv[2];
const gitOnly = process.argv.includes("--git-only");
if (!id || id.startsWith("--")) {
  process.stderr.write("用法：audit.mjs <ID> [--git-only]\n");
  process.exit(2);
}

const tracker = trackerFor(id);
const commits = ticketCommits(id);
const dirty = sh("git", ["status", "--porcelain"]).split("\n").filter(Boolean);
const touchesUi = commits.some((commit) =>
  sh("git", ["show", "--name-only", "--format=", commit.full]).split("\n").some(isUiFile),
);
const report = auditReport({
  id,
  gitOnly,
  commits,
  dirty,
  issue: gitOnly ? null : tracker.fetchIssue(id),
  trackerName: tracker.name,
  touchesUi,
});
process.stdout.write(report.text);
process.exit(report.exitCode);
