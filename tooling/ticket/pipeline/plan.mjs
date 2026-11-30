// 只读规划的纯函数：吃 `multica issue children <PARENT> --output json`，按 stage 与
// 票面「阻塞于」给出可开工顺序。不读写文件、不调用 tracker。
//
// 输入形状以 tracker 实际输出为准：
//   {stages: [{stage, total, done, issues}], total, unstaged: [issue]}
// issue 至少包含 identifier、number、status、description、labels。
//
// 判定：done / review / blocked / triage / waiting / ready。
// stage 是顺序屏障；同 stage 内按票号排序。没有 stage 的票排在有 stage 的票之后。
// `skipped` 是编排者移出本轮的票：只解除阶段屏障，票面显式「阻塞于」它的票仍等待。
import { AGENT_LABEL, blockersOf, criteriaOf, labelsOf, SATISFIED } from "../issue.mjs";

function numberOf(issue) {
  return issue.number;
}

function normalize(data) {
  if (!Array.isArray(data?.stages) || !Array.isArray(data?.unstaged)) {
    throw new Error("输入不是 multica issue children JSON：需要 stages 和 unstaged 数组");
  }
  const out = [];
  for (const group of data.stages) {
    for (const issue of group.issues) {
      out.push({ ...issue, stage: group.stage });
    }
  }
  for (const issue of data.unstaged) {
    out.push({ ...issue, stage: null });
  }
  return out;
}

function groupsOf(issues) {
  const stages = [...new Set(issues.map((issue) => issue.stage).filter((stage) => stage != null))];
  stages.sort((left, right) => left - right);
  const groups = stages.map((stage) => ({
    stage,
    issues: issues
      .filter((issue) => issue.stage === stage)
      .sort((a, b) => numberOf(a) - numberOf(b)),
  }));
  const unstaged = issues
    .filter((issue) => issue.stage == null)
    .sort((left, right) => numberOf(left) - numberOf(right));
  if (unstaged.length > 0) groups.push({ stage: null, issues: unstaged });
  return groups;
}

function satisfied(issue) {
  return SATISFIED.has(issue.status);
}

export function buildPlan(data, options = {}) {
  const resolved = new Set(options.resolved ?? []);
  const skipped = new Set(options.skipped ?? []);
  const issues = normalize(data);
  if (issues.length === 0) throw new Error("没有子票：检查输入是否来自 multica issue children");

  const byId = new Map(issues.map((issue) => [issue.identifier, issue]));
  const rows = [];
  let earlierSatisfied = true;

  for (const group of groupsOf(issues)) {
    for (const issue of group.issues) {
      const blockers = blockersOf(issue);
      const internal = blockers.filter((key) => byId.has(key));
      const external = blockers.filter((key) => !byId.has(key) && !resolved.has(key));
      const unmet = internal.filter((key) => !satisfied(byId.get(key)));
      const notes = [];

      let verdict;
      if (issue.status === "done" || issue.status === "cancelled") {
        verdict = "done";
      } else if (issue.status === "in_review") {
        verdict = "review";
        const criteria = criteriaOf(issue.description);
        const partial = criteria.filter((item) => item.deviation).length;
        const open = criteria.filter((item) => !item.checked && !item.deviation).length;
        notes.push(`待人工验收（部分 ${partial}，未验证 ${open}）`);
      } else if (issue.status === "blocked") {
        verdict = "blocked";
        notes.push("状态 blocked，先解除阻塞");
      } else if (!labelsOf(issue).includes(AGENT_LABEL)) {
        verdict = "triage";
        notes.push("缺 ready-for-agent，先分诊");
      } else if (!earlierSatisfied) {
        verdict = "waiting";
        notes.push("等更早阶段");
      } else if (unmet.length > 0) {
        verdict = "waiting";
        notes.push(`等 ${unmet.join(",")}`);
      } else if (external.length > 0) {
        verdict = "waiting";
        notes.push(`外部依赖 ${external.join(",")}，核实后用 --resolved 放行`);
      } else {
        verdict = "ready";
      }

      rows.push({
        identifier: issue.identifier,
        stage: group.stage,
        status: issue.status,
        verdict,
        notes: notes.join("；"),
      });
    }
    earlierSatisfied &&= group.issues.every(
      (issue) => satisfied(issue) || skipped.has(issue.identifier),
    );
  }

  const counts = rows.reduce((sum, row) => {
    sum[row.verdict] = (sum[row.verdict] ?? 0) + 1;
    return sum;
  }, {});
  const next = rows.find((row) => row.verdict === "ready")?.identifier ?? null;
  return { rows, counts, next };
}
