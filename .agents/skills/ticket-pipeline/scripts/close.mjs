#!/usr/bin/env node
// Multica 票收尾一条命令做完：docs/agents/issue-tracker.md「收尾三步」+ 收尾核对。
//
//   close.mjs <SIG-n> <证据.md>
//
// 1. 勾 AC：读最新正文，AC 小节内的 `- [ ]` 改 `- [x]`（勾选即签字——只在 AC 都验过后跑），整篇写回；
//    合入闸 AC（pnpm check / ci-ok）跳过，留给编排者第 5 步 tick-gate.mjs（见 acceptance.mjs）；
// 2. 证据评论：<证据.md> 原样作为评论发出（写法与必含四样见手册「收尾三步」第 2 步）；
// 3. 状态推到 done；
// 4. 有父票则跑 scripts/multica-advance.mjs 放行下一批 frontier（ADR-0315）；
// 5. 跑 audit.mjs 五项核对，退出码沿用 audit 的。
// 只认 SIG-<n>：在途 Linear 流水线（SIGLA-<n>）仍按原 Linear 命令收尾。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { multicaJson, multicaRun, trackerOf } from "../../../../scripts/multica-cli.mjs";
import { tickAcceptance } from "./acceptance.mjs";

const [id, evidencePath] = process.argv.slice(2);
if (trackerOf(id) !== "multica" || !evidencePath) {
  process.stderr.write("用法：close.mjs <SIG-n> <证据.md>（只收 Multica 票）\n");
  process.exit(2);
}
// audit 在当前目录读 git（票的提交在哪个 worktree 就在哪跑）——先验，免得写完 tracker 才在第 4 步失败
if (spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { stdio: "ignore" }).status !== 0) {
  process.stderr.write("须在票的提交所在的 git 工作区里运行（第 4 步 audit 要读 git log）\n");
  process.exit(2);
}
const evidence = path.resolve(evidencePath);
if (!fs.existsSync(evidence) || fs.readFileSync(evidence, "utf8").trim() === "") {
  process.stderr.write(`证据文件不存在或为空：${evidence}\n`);
  process.exit(2);
}

const { description, ticked } = tickAcceptance(multicaJson(["issue", "get", id]).description ?? "");
if (ticked > 0) {
  const acFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "close-")), `${id}-ac.md`);
  fs.writeFileSync(acFile, description);
  multicaRun(["issue", "update", id, "--description-file", acFile, "--allow-external-file"]);
}
process.stdout.write(`✓ AC：本次勾上 ${ticked} 条\n`);

multicaRun(["issue", "comment", "add", id, "--content-file", evidence, "--allow-external-file"]);
process.stdout.write("✓ 证据评论已发\n");

multicaRun(["issue", "status", id, "done"]);
process.stdout.write("✓ 状态：done\n");

const parentId = multicaJson(["issue", "get", id]).parent_issue_id;
if (parentId) {
  const parent = multicaJson(["issue", "get", parentId]).identifier ?? parentId;
  spawnSync(
    process.execPath,
    [
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "../../../../scripts/multica-advance.mjs",
      ),
      parent,
    ],
    {
      stdio: "inherit",
    },
  );
}
process.stdout.write("\n");

const audit = spawnSync(
  process.execPath,
  [path.join(path.dirname(fileURLToPath(import.meta.url)), "audit.mjs"), id],
  { stdio: "inherit" },
);
process.exit(audit.status ?? 1);
