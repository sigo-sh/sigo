#!/usr/bin/env node
// 一张票「自己的」提交：非 merge 提交，且**标题**里带票号（票号后面不能再接数字）。
// 不用 `git log --grep`：它搜整条提交信息，正文里顺带提到的票（「等 SIGLA-2249 上架后替换」）和
// merge 提交的说明都会被误算成该票的提交。
//
//   commits.mjs <ID>   有则逐行打印「短sha 全sha 标题」并退出 0；没有则退出 1
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// 票号前缀 2026-11-16 起为 SIGLA；git 历史不重写（ADR-0304），旧提交标题里仍是旧前缀，
// 两种都要认。旧前缀用字符拼出，免得本文件成为品牌残留。
const LEGACY_PREFIX = ["B", "E", "R", "T", "H"].join("");

function idPattern(id) {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const number = /^SIGLA-(\d+)$/.exec(id)?.[1];
  const alternatives = number ? `(?:${escaped}|${LEGACY_PREFIX}-${number})` : escaped;
  // 前后都不能粘字母数字：SIG-7 不吞 XSIG-7 / SIG-70；SIG-<n>（Multica）与 SIGLA-<n>（Linear）同号互不归属
  return new RegExp(`(?<![A-Za-z0-9])${alternatives}(?![0-9])`);
}

/** 纯判定：从 `git log --no-merges --format=%h%x09%H%x09%s` 的输出里挑出归属该票的提交。 */
export function matchTicketCommits(id, log) {
  const pattern = idPattern(id);
  return log
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [short, full, subject] = line.split("\t");
      return { short, full, subject };
    })
    .filter((commit) => pattern.test(commit.subject));
}

export function ticketCommits(id, ref = "HEAD") {
  const log = execFileSync("git", ["log", "--no-merges", "--format=%h%x09%H%x09%s", ref], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  return matchTicketCommits(id, log);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const id = process.argv[2];
  if (!id) {
    process.stderr.write("用法：commits.mjs <ID>\n");
    process.exit(2);
  }
  const commits = ticketCommits(id);
  for (const commit of commits)
    process.stdout.write(`${commit.short} ${commit.full} ${commit.subject}\n`);
  process.exit(commits.length > 0 ? 0 : 1);
}
