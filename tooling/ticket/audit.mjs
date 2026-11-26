// 单票只读复核：提交、工作区、后台进程、验收框、证据评论、tracker 状态、过渡物去向。
// ✗ 项附带可原样发回执行会话的「补发」。close 已在写入前拦下大部分问题，这里复核 tracker 与 git 是否一致。
import { itemsOf, numbersOf, sectionOf } from "./evidence.mjs";
import { listPaths } from "./git.mjs";

const KEY = /\bSIGO-\d+\b/g;

/**
 * 按票当前状态判：done 要求全部勾选；in_review / blocked 允许留空框（提醒）；blocked 不要求提交和质量门。
 * commits 由调用方按票号（父票含子票号）筛好，这里不再二次过滤。
 * leftovers 是本 worktree 的残留进程（见 processes.mjs）；不在 worktree 里复核时不传，跳过这一项。
 * @param {{id: string, issue: {status: string, description: string},
 *   comments: {content: string, created_at: string}[], commits: {sha: string, subject: string}[],
 *   dirty: string[], siblings: string[], leftovers?: {pid: number, command: string}[]}} input
 */
export function auditTicket({ id, issue, comments, commits, dirty, siblings, leftovers }) {
  const checks = [];
  const ok = (label, detail = "") => checks.push({ level: "ok", label, detail });
  const warn = (label, detail) => checks.push({ level: "warn", label, detail });
  const fail = (label, detail, fix) => checks.push({ level: "fail", label, detail, fix });

  const blocked = issue.status === "blocked";
  const own = commits;
  if (own.length > 0) ok("提交", own.map((commit) => `${commit.sha} ${commit.subject}`).join("；"));
  else if (blocked) warn("提交", "blocked：还没有本票提交");
  else
    fail(
      "提交",
      `main..HEAD 没有标题含 ${id} 的提交`,
      `按 commit skill 提交本票改动，提交标题带 (${id})，不 push。`,
    );

  if (dirty.length === 0) ok("工作区", "干净");
  else
    fail(
      "工作区",
      listPaths(dirty),
      `工作区还有未提交文件：${listPaths(dirty)}。属于本票就提交，调试产物就删除，然后汇报。`,
    );

  if (leftovers?.length === 0) ok("后台进程", "无残留");
  else if (leftovers) {
    const listed = leftovers.map((row) => `${row.pid} ${row.command.slice(0, 80)}`).join("；");
    fail(
      "后台进程",
      listed,
      `停掉本会话启动的后台进程（${leftovers.map((row) => row.pid).join(", ")}），再停下汇报：它们让会话一直显示 working，编排者的 hc wait 收不到停下信号。`,
    );
  }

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
  const listed = numbersOf(deviations);
  const orphan = partial.filter((number) => !listed.has(number));
  if (orphan.length > 0) {
    fail(
      "验收框",
      `部分勾选引用的偏差 ${orphan.join(",")} 在证据里找不到`,
      `证据「偏差」小节补上编号 ${orphan.join("、")} 的说明，或改正验收框里的编号。`,
    );
  } else if (open.length > 0 && (blocked || issue.status === "in_review")) {
    warn("验收框", `${open.length} 项未勾（${issue.status}）：汇报里列出还要验什么`);
  } else if (open.length > 0) {
    fail(
      "验收框",
      `${open.length} 项未勾`,
      "验收标准还有 `- [ ]`：证据里已验证的标 `[x]`，部分验证的标 `[~]` 并写（偏差 N），重跑 close；完全没验证的用 close --in-review 或 --blocked。",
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
    const shas =
      (blocked && own.length === 0) ||
      own.some((commit) => evidence.content.includes(commit.sha.slice(0, 7)));
    const gate = (blocked && own.length === 0) || /pnpm check/.test(evidence.content);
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
      "每条过渡物写明「由 SIGO-x 删除」，SIGO-x 必须是同一父票下的后续子票；没有合适的票就当场删除过渡物。",
    );
  } else if (carry.length > 0) {
    ok("过渡物", carry.map((item) => `${item.to.join(",")} ← ${item.text}`).join("；"));
  }

  if (issue.status === "done") ok("状态", "done");
  else if (issue.status === "in_review") warn("状态", "in_review：汇报里列出还要人工验什么");
  else if (blocked) warn("状态", "blocked：汇报里写明卡在哪、等谁");
  else
    fail(
      "状态",
      issue.status,
      "验收和证据齐全后推进状态：全部验证 `done`，需要人工验收 `in_review`，外部卡住 `blocked`（都带 --no-start）。",
    );

  return { checks, carry, deviations: itemsOf(deviations) };
}

const MARK = { ok: "✓", warn: "⚠", fail: "✗" };

/** 复核结果渲染成文本；有 ✗ 时退出码 1。 */
export function formatAudit(result) {
  const out = result.checks.map(
    (check) => `${MARK[check.level]} ${check.label}${check.detail ? `：${check.detail}` : ""}`,
  );
  const fixes = result.checks.filter((check) => check.level === "fail");
  if (fixes.length > 0) {
    out.push("", "补发：", ...fixes.map((check, index) => `${index + 1}. ${check.fix}`));
  }
  if (result.deviations.length > 0) {
    out.push("", "偏差（逐条判断去向）：", ...result.deviations.map((line) => `- ${line}`));
  }
  if (result.carry.length > 0) {
    out.push(
      "",
      "过渡物（交接到下游票）：",
      ...result.carry.map((item) => `- ${item.to.join(",")}：${item.text}`),
    );
  }
  return { text: `${out.join("\n")}\n`, exitCode: fixes.length > 0 ? 1 : 0 };
}
