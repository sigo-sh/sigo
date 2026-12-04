// 证据纯函数：模板、小节解析、校验、渲染成票面评论。
//
// 执行者只写判断：命令与结果、验收对照、偏差、过渡物、未验证。
// 提交、分支、质量门这类机器事实由 close 从 git 和 check 记录填入，不由人手写。

import { duplicateCriteria } from "./issue.mjs";

const KEY = /\bSIGO-\d+\b/g;
export const SECTIONS = ["命令与结果", "验收对照", "偏差", "过渡物", "未验证"];
const ROW = /^- \[([ xX~])\] (.*)$/;
const PLACEHOLDER = /<命令>|<实际输出摘要>/;
const ARROW = " → ";
const DEVIATION_REF = /[（(]偏差\s*(\d+)[）)]/;

export function headingOf(id) {
  return `## 验收证据 ${id}`;
}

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

/** 小节条目：去掉列表符号与编号；单独的「无」不算条目。 */
export function itemsOf(section) {
  return (section ?? [])
    .map((line) => line.replace(/^(?:[-*]|\d+[.)、])\s*/, "").trim())
    .filter((line) => line && !/^无[。.]?$/.test(line));
}

/** 小节里出现的编号（`1.`、`2)`、`3、`）。 */
export function numbersOf(section) {
  return new Set(
    (section ?? []).flatMap((line) => {
      const match = /^(\d+)[.)、]/.exec(line);
      return match ? [match[1]] : [];
    }),
  );
}

/** start 生成的模板：验收对照按票面原文逐条预填为未验证。 */
export function evidenceTemplate(id, criteria, { plan = false } = {}) {
  const rows = criteria.map((criterion) => `  - [ ] ${criterion.text}${ARROW}`);
  return [
    headingOf(id),
    "",
    "<!-- 提交、分支、质量门由 close 自动填写，不要手写。",
    "     验收对照：[x] 已验证，[~] 部分验证并在结果里写（偏差 N），[ ] 未验证；→ 后写结果与证据路径。",
    "     原文不要改，close 按原文回写票面验收框。",
    "     过渡物：只登记本票留下、由同父票子票删除的临时实现，每条写「由 SIGO-<n> 删除」；",
    "     本票删掉的前序过渡物、发现的前序遗留问题写进偏差。 -->",
    "",
    ...(plan ? ["<!-- 开工验收安排：采集人 __；可用时间 __；设备或参考图 __。 -->", ""] : []),
    "- 命令与结果：",
    "  - `<命令>` → <实际输出摘要>",
    "- 验收对照：",
    ...rows,
    "- 偏差：",
    "  无",
    "- 过渡物：",
    "  无",
    "- 未验证：",
    "  无",
    "",
  ].join("\n");
}

/**
 * 解析验收对照行，按原文前缀匹配票面验收标准（原文里可以含 →）。
 * @returns {{rows: {mark: string, text: string | null, proof: string, raw: string}[]}}
 */
function parseRows(section, criteria) {
  const texts = criteria.map((criterion) => criterion.text).sort((a, b) => b.length - a.length);
  return (section ?? []).map((line) => {
    const match = ROW.exec(line);
    if (!match) return { mark: null, text: null, proof: "", raw: line };
    const rest = match[2];
    const text = texts.find(
      (candidate) => rest === candidate || rest.startsWith(candidate + ARROW.trimEnd()),
    );
    const proof = text
      ? rest
          .slice(text.length)
          .replace(/^\s*→\s*/, "")
          .trim()
      : "";
    return { mark: match[1].toLowerCase(), text: text ?? null, proof, raw: line };
  });
}

/**
 * 校验执行者写的证据。siblings 为同父票子票号（无父票时为空数组）。
 * blocked：票在动手前就被外部条件卡住，「命令与结果」可以没有，未验证行可以不写结果。
 * @returns {{problems: string[], verdicts: Map<string, {mark: "x" | "~" | " ", deviation: string | null}>}}
 */
export function checkEvidence(content, { id, criteria, siblings, blocked = false }) {
  const problems = [];
  const duplicated = duplicateCriteria(criteria);
  if (duplicated.length > 0) {
    problems.push(`票面验收标准原文重复，先改票面让每条可区分：${duplicated.join("、")}`);
  }
  const verdicts = new Map();
  const text = stripComments(content);
  const firstLine = text.split("\n").find((line) => line.trim());
  if (firstLine?.trim() !== headingOf(id)) problems.push(`第一行必须是「${headingOf(id)}」`);

  for (const name of SECTIONS) {
    if (sectionOf(text, name) === null) problems.push(`缺「${name}」小节`);
  }
  const commands = itemsOf(sectionOf(text, "命令与结果")).filter((item) => !PLACEHOLDER.test(item));
  if (!blocked && PLACEHOLDER.test(text)) problems.push("「命令与结果」还是模板占位");
  if (!blocked && commands.length === 0) problems.push("「命令与结果」没有实际跑过的命令");

  const deviations = numbersOf(sectionOf(text, "偏差"));
  const rows = parseRows(sectionOf(text, "验收对照"), criteria);
  for (const row of rows) {
    if (row.mark === null) {
      problems.push(`验收对照行格式不对：${row.raw}`);
      continue;
    }
    if (row.text === null) {
      problems.push(`验收对照行对不上票面原文：${row.raw}`);
      continue;
    }
    if (verdicts.has(row.text)) {
      problems.push(`验收对照重复：${row.text}`);
      continue;
    }
    if (!row.proof && !(blocked && row.mark === " ")) {
      problems.push(`验收对照没写结果：${row.text}`);
    }
    let deviation = null;
    if (row.mark === "~") {
      deviation = DEVIATION_REF.exec(row.proof)?.[1] ?? null;
      if (!deviation) problems.push(`部分验证要在结果里写（偏差 N）：${row.text}`);
      else if (!deviations.has(deviation)) {
        problems.push(`「偏差」小节没有编号 ${deviation}：${row.text}`);
      }
    }
    verdicts.set(row.text, { mark: row.mark, deviation });
  }
  for (const criterion of criteria) {
    if (!verdicts.has(criterion.text)) problems.push(`验收对照缺：${criterion.text}`);
  }

  for (const item of itemsOf(sectionOf(text, "过渡物"))) {
    const targets = [...item.matchAll(KEY)].map((match) => match[0]);
    if (!targets.some((key) => key !== id && siblings.includes(key))) {
      problems.push(
        siblings.length === 0
          ? `没有父票时不能留过渡物，当场删除：${item}`
          : `过渡物要写明由哪张同父票子票删除：${item}`,
      );
    }
  }
  return { problems, verdicts };
}

/** 未验证的验收标准原文。 */
export function unverified(verdicts) {
  return [...verdicts].filter(([, verdict]) => verdict.mark === " ").map(([text]) => text);
}

function stripComments(content) {
  return String(content).replace(/<!--[\s\S]*?-->\n?/g, "");
}

/** @param {import("../check/playwright-summary.mjs").PlaywrightSummary | undefined} summary */
export function formatPlaywrightSummary(summary, { asList = false } = {}) {
  if (!summary) return [];
  const prefix = asList ? "  - " : "";
  const itemPrefix = asList ? "    - " : "  - ";
  return [
    `${prefix}Playwright：${summary.workers} 个 worker，项目重试上限 ${summary.retries} 次。`,
    `${prefix}重试后通过：${summary.flaky.length ? "" : "无"}`,
    ...summary.flaky.map((title) => `${itemPrefix}${title}`),
  ];
}

/**
 * 票面评论：标题 + 机器事实 + 执行者正文（去掉标题与注释）。
 * @param {{id: string, branch: string, commits: {sha: string, subject: string}[],
 *   check: {tree: string, durationMs: number, finishedAt: string, playwright?: import("../check/playwright-summary.mjs").PlaywrightSummary} | null, quickCheck?: boolean}} facts
 */
export function renderEvidence(content, { id, branch, commits, check, quickCheck = false }) {
  const body = stripComments(content)
    .split("\n")
    .filter((line) => line.trim() !== headingOf(id) && !PLACEHOLDER.test(line))
    .join("\n")
    .trim();
  const gate = check
    ? `\`pnpm check:full\` 通过（tree \`${check.tree.slice(0, 10)}\`，${Math.round(check.durationMs / 1000)}s，${check.finishedAt}）`
    : quickCheck
      ? "`pnpm check` 通过；全量回归延后至父票或集成分支统一收尾"
      : "未跑（票被外部条件卡住）";
  return [
    headingOf(id),
    "",
    "- 提交：",
    ...(commits.length > 0
      ? commits.map((commit) => `  - \`${commit.sha}\` ${commit.subject}`)
      : ["  无"]),
    `- 分支：${branch}`,
    `- 质量门：${gate}`,
    ...formatPlaywrightSummary(check?.playwright, { asList: true }),
    body,
    "",
  ].join("\n");
}
