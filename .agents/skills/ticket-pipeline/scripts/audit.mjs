#!/usr/bin/env node
// 单票机械核对：提交、工作区、验收框、证据评论、tracker 状态、过渡物去向。
// 只读 tracker 与 git；✗ 项附带可原样发回子会话的「补发」。
//
//   node audit.mjs <PARENT> <ID>
//
// 退出码：0 全部 ✓（可含 ⚠），1 有 ✗，2 用法或读取错误。
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";

import { readComments, readIssue } from "./tracker.mjs";

const KEY = /\bHERD-\d+\b/g;

/** 顶层小节：`- 名称：` 或 `## 名称` 开头，正文是其后缩进或列表行，直到下一个顶层小节。 */
export function sectionOf(content, name) {
  const lines = String(content).split("\n");
  const marker = new RegExp(`^(?:[-*]\\s+|#{2,}\\s+)${name}[：:]?(.*)$`);
  const start = lines.findIndex((line) => marker.test(line));
  if (start === -1) return null;
  const inline = marker.exec(lines[start])[1].trim();
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (/^(?:[-*]\s+\S|#{1,6}\s)/.test(line)) break;
    if (line.trim()) body.push(line.trim());
  }
  return [inline, ...body].filter(Boolean);
}

function itemsOf(section) {
  return (section ?? [])
    .map((line) => line.replace(/^(?:[-*]|\d+[.)、])\s*/, "").trim())
    .filter((line) => line && !/^无[。.]?$/.test(line));
}

function numbered(section) {
  return new Set(
    (section ?? []).flatMap((line) => {
      const match = /^(\d+)[.)、]/.exec(line);
      return match ? [match[1]] : [];
    }),
  );
}

/**
 * @param {{id: string, issue: {status: string, description: string},
 *   comments: {content: string, created_at: string}[], commits: {sha: string, subject: string}[],
 *   dirty: string[], siblings: string[]}} input
 */
export function auditTicket({ id, issue, comments, commits, dirty, siblings }) {
  const checks = [];
  const ok = (label, detail = "") => checks.push({ level: "ok", label, detail });
  const warn = (label, detail) => checks.push({ level: "warn", label, detail });
  const fail = (label, detail, fix) => checks.push({ level: "fail", label, detail, fix });

  const own = commits.filter((commit) => commit.subject.includes(id));
  if (own.length > 0) ok("提交", own.map((commit) => `${commit.sha} ${commit.subject}`).join("；"));
  else
    fail(
      "提交",
      `base..HEAD 没有标题含 ${id} 的提交`,
      `按 commit skill 提交本票改动，提交标题带 (${id})，不 push。`,
    );

  if (dirty.length === 0) ok("工作区", "干净");
  else
    fail(
      "工作区",
      dirty.join("、"),
      `工作区还有未提交文件：${dirty.join("、")}。属于本票就提交，调试产物就删除，然后汇报。`,
    );

  // 取最新一条证据评论。
  const evidence = comments
    .filter((comment) => comment.content.includes(`验收证据 ${id}`))
    .reduce(
      (latest, comment) => (!latest || comment.created_at > latest.created_at ? comment : latest),
      undefined,
    );
  const deviations = sectionOf(evidence?.content ?? "", "偏差");

  const description = issue.description ?? "";
  const open = description.split("\n").filter((line) => /^\s*- \[ \]/.test(line));
  const partial = [...description.matchAll(/（部分：见偏差\s*(\d+)）/g)].map((match) => match[1]);
  const listed = numbered(deviations);
  const orphan = partial.filter((number) => !listed.has(number));
  if (open.length > 0) {
    fail(
      "验收框",
      `${open.length} 项未勾`,
      "验收标准还有 `- [ ]`：已验证的勾 `- [x]`，部分验证的写 `- [x] 原文（部分：见偏差 N）` 并在证据「偏差」写同编号；完全没验证的保留空框并把票推到 in_review 或 blocked。",
    );
  } else if (orphan.length > 0) {
    fail(
      "验收框",
      `部分勾选引用的偏差 ${orphan.join(",")} 在证据里找不到`,
      `证据「偏差」小节补上编号 ${orphan.join("、")} 的说明，或改正验收框里的编号。`,
    );
  } else {
    ok("验收框", partial.length > 0 ? `全部勾选，含部分 ${partial.join(",")}` : "全部勾选");
  }

  if (!evidence) {
    fail(
      "证据",
      "没有「验收证据」评论",
      `在票上发证据评论，标题「## 验收证据 ${id}」，含提交、质量门、命令与结果、验收对照、偏差、过渡物、未验证。`,
    );
  } else {
    const missing = ["偏差", "过渡物", "未验证"].filter(
      (name) => sectionOf(evidence.content, name) === null,
    );
    const shas = own.some((commit) => evidence.content.includes(commit.sha.slice(0, 7)));
    const gate = /pnpm check/.test(evidence.content);
    if (missing.length > 0 || !shas || !gate) {
      const gaps = [
        ...missing.map((name) => `缺「${name}」小节`),
        ...(shas ? [] : ["没写本票提交 sha"]),
        ...(gate ? [] : ["没写 pnpm check 结果"]),
      ];
      fail("证据", gaps.join("；"), `证据评论${gaps.join("、")}；补一条完整的证据评论。`);
    } else {
      ok("证据", evidence.created_at);
    }
  }

  const carry = itemsOf(sectionOf(evidence?.content ?? "", "过渡物")).map((text) => ({
    text,
    to: [...text.matchAll(KEY)].map((match) => match[0]).filter((key) => key !== id),
  }));
  const homeless = carry.filter((item) => !item.to.some((key) => siblings.includes(key)));
  if (homeless.length > 0) {
    fail(
      "过渡物",
      homeless.map((item) => item.text).join("；"),
      "每条过渡物写明「由 HERD-x 删除」，HERD-x 必须是同一父票下的后续子票；没有合适的票就当场删除过渡物。",
    );
  } else if (carry.length > 0) {
    ok("过渡物", carry.map((item) => `${item.to.join(",")} ← ${item.text}`).join("；"));
  }

  if (issue.status === "done") ok("状态", "done");
  else if (issue.status === "in_review") warn("状态", "in_review：汇报里列出还要人工验什么");
  else
    fail(
      "状态",
      issue.status,
      "验收和证据齐全后推进状态：全部验证 `done`，需要人工验收 `in_review`，外部卡住 `blocked`（都带 --no-start）。",
    );

  return { checks, carry, deviations: itemsOf(deviations) };
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8" }).trimEnd();
}

function main(argv) {
  const [parent, id] = argv.slice(2);
  if (!parent || !id) {
    process.stderr.write("用法: node audit.mjs <PARENT> <ID>\n");
    return 2;
  }
  const common = git(["rev-parse", "--git-common-dir"]);
  const state = JSON.parse(readFileSync(`${common}/ticket-pipeline/${parent}.json`, "utf8"));
  const commits = git(["log", "--format=%h%x09%s", `${state.base}..HEAD`])
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [sha, ...subject] = line.split("\t");
      return { sha, subject: subject.join("\t") };
    });
  const dirty = git(["status", "--porcelain"])
    .split("\n")
    .filter(Boolean)
    .map((line) => line.slice(3));
  const result = auditTicket({
    id,
    issue: readIssue(id),
    comments: readComments(id),
    commits,
    dirty,
    siblings: state.tickets.map((ticket) => ticket.id),
  });

  const mark = { ok: "✓", warn: "⚠", fail: "✗" };
  for (const check of result.checks) {
    process.stdout.write(
      `${mark[check.level]} ${check.label}${check.detail ? `：${check.detail}` : ""}\n`,
    );
  }
  const fixes = result.checks.filter((check) => check.level === "fail");
  if (fixes.length > 0) {
    process.stdout.write(
      `\n补发：\n${fixes.map((check, index) => `${index + 1}. ${check.fix}`).join("\n")}\n`,
    );
  }
  if (result.deviations.length > 0) {
    process.stdout.write(
      `\n偏差（逐条判断去向）：\n${result.deviations.map((line) => `- ${line}`).join("\n")}\n`,
    );
  }
  if (result.carry.length > 0) {
    process.stdout.write(
      `\n过渡物（交接到下游票）：\n${result.carry.map((item) => `- ${item.to.join(",")}：${item.text}`).join("\n")}\n`,
    );
  }
  return fixes.length > 0 ? 1 : 0;
}

if (process.argv[1]?.endsWith("audit.mjs")) {
  try {
    process.exitCode = main(process.argv);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}
