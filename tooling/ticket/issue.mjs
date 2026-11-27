// 票面纯函数：标签、阻塞、验收标准解析与勾选、开工前置。不调用 tracker。

export const AGENT_LABEL = "ready-for-agent";
/** 阻塞票处于这些状态时视为已满足。 */
export const SATISFIED = new Set(["done", "cancelled", "in_review"]);
/** start 接受的起始状态；in_progress 只用于续跑。 */
export const STARTABLE = new Set(["backlog", "todo", "in_progress"]);

const KEY = /\b[A-Z][A-Z0-9]+-\d+\b/g;
const BLOCKER_HEADING = /^##\s*(?:阻塞于|直接前置能力|依赖|Blocked by)\s*$/i;
const CRITERION = /^(\s*)- \[([ xX])\] (.*)$/;
const PARTIAL = /（部分：见偏差\s*(\d+)）\s*$/;

export function isTicketId(value) {
  return /^SIGO-\d+$/.test(String(value));
}

export function labelsOf(issue) {
  return (issue.labels ?? []).map((label) => label.name);
}

function sectionBody(description, heading) {
  const lines = String(description ?? "").split("\n");
  const start = lines.findIndex((line) => heading.test(line.trim()));
  if (start === -1) return "";
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line)) break;
    body.push(line);
  }
  return body.join("\n");
}

/** 票面「阻塞于」小节里引用的票号，去重并排除自己。 */
export function blockersOf(issue) {
  const keys = [...sectionBody(issue.description, BLOCKER_HEADING).matchAll(KEY)].map(
    (match) => match[0],
  );
  return [...new Set(keys)].filter((key) => key !== issue.identifier);
}

/**
 * 正文里的验收框，按出现顺序。`text` 去掉了「（部分：见偏差 N）」后缀，是与证据对照的原文。
 * @returns {{index: number, checked: boolean, text: string, deviation: string | null}[]}
 */
export function criteriaOf(description) {
  return String(description ?? "")
    .split("\n")
    .flatMap((line, index) => {
      const match = CRITERION.exec(line);
      if (!match) return [];
      const partial = PARTIAL.exec(match[3]);
      return [
        {
          index,
          checked: match[2] !== " ",
          text: match[3].replace(PARTIAL, "").trim(),
          deviation: partial ? partial[1] : null,
        },
      ];
    });
}

/** 原文相同的验收标准（证据按原文对照，重复的无法区分）。 */
export function duplicateCriteria(criteria) {
  const seen = new Set();
  const duplicated = new Set();
  for (const { text } of criteria) {
    if (seen.has(text)) duplicated.add(text);
    seen.add(text);
  }
  return [...duplicated];
}

/**
 * 按证据结论回写验收框。verdicts 以原文为键：`x` 已验证，`~` 部分验证（带偏差编号），` ` 未验证。
 * 正文里其余内容逐字保留。
 * @param {string} description
 * @param {Map<string, {mark: "x" | "~" | " ", deviation?: string | null}>} verdicts
 */
export function applyVerdicts(description, verdicts) {
  const lines = description.split("\n");
  for (const criterion of criteriaOf(description)) {
    const verdict = verdicts.get(criterion.text);
    if (!verdict) continue;
    const indent = CRITERION.exec(lines[criterion.index])[1];
    lines[criterion.index] =
      verdict.mark === "~"
        ? `${indent}- [x] ${criterion.text}（部分：见偏差 ${verdict.deviation}）`
        : `${indent}- [${verdict.mark}] ${criterion.text}`;
  }
  return lines.join("\n");
}

/**
 * 父票收口前置：start / close 要 `- [ ]` 验收标准。规划时就报出，好在确认门上和用户一起定清单，
 * 不要等到收口才发现票面要改。
 * @returns {string[]} 提示行，空数组表示父票票面可收口
 */
export function parentWarnings(issue) {
  if (criteriaOf(issue.description).length > 0) return [];
  return [
    `⚠ 父票 ${issue.identifier} 票面没有 \`- [ ]\` 验收标准，收口时 start / close 会拒绝：确认门上起草清单，用户确认后写入票面。`,
  ];
}

/**
 * 开工前置。blockerStatuses：阻塞票号 → tracker 状态（读不到为 undefined）。
 * @returns {string[]} 不满足的原因，空数组表示可开工
 */
export function startProblems(issue, blockerStatuses) {
  const problems = [];
  if (!STARTABLE.has(issue.status)) {
    problems.push(`状态是 ${issue.status}，只有 backlog / todo / in_progress 能开工`);
  }
  if (!labelsOf(issue).includes(AGENT_LABEL)) problems.push(`缺 ${AGENT_LABEL} 标签，先分诊`);
  const criteria = criteriaOf(issue.description);
  if (criteria.length === 0) problems.push("票面没有 `- [ ]` 验收标准");
  const duplicated = duplicateCriteria(criteria);
  if (duplicated.length > 0) problems.push(`验收标准原文重复，先改票面：${duplicated.join("、")}`);
  for (const key of blockersOf(issue)) {
    const status = blockerStatuses.get(key);
    if (!SATISFIED.has(status)) problems.push(`阻塞于 ${key}（${status ?? "读不到"}）`);
  }
  return problems;
}
