#!/usr/bin/env node
// 只读规划：读取 `multica issue children <PARENT> --output json`，按 stage 与
// 票面「阻塞于」给出可开工顺序。不写 tracker，不写工作区。
//
//   node .agents/skills/ticket-pipeline/scripts/plan.mjs <children.json> [--resolved HERD-N]...
//
// 判定：done / review / blocked / triage / waiting / ready。
// stage 是顺序屏障；同 stage 内按票号排序。没有 stage 的票排在有 stage 的票之后。
import { readFileSync } from "node:fs";
import process from "node:process";

const SATISFIED = new Set(["done", "cancelled", "in_review"]);
const AGENT_LABEL = "ready-for-agent";
const KEY = /\b[A-Z][A-Z0-9]+-\d+\b/g;
const HEADING = /^##\s*(?:阻塞于|直接前置能力|依赖)\s*$/;

function numberOf(issue) {
  if (typeof issue.number === "number") return issue.number;
  return Number(String(issue.identifier).split("-").at(-1)) || 0;
}

function blockerText(description) {
  const lines = String(description ?? "").split("\n");
  const start = lines.findIndex((line) => HEADING.test(line.trim()));
  if (start === -1) return "";
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line)) break;
    body.push(line);
  }
  return body.join("\n");
}

export function blockersOf(issue) {
  const keys = [...blockerText(issue.description).matchAll(KEY)].map(
    (match) => match[0],
  );
  return [...new Set(keys)].filter((key) => key !== issue.identifier);
}

function normalize(data) {
  if (Array.isArray(data))
    return data.map((issue) => ({ ...issue, stage: issue.stage ?? null }));
  if (Array.isArray(data.issues)) {
    return data.issues.map((issue) => ({
      ...issue,
      stage: issue.stage ?? null,
    }));
  }
  const out = [];
  for (const group of data.stages ?? []) {
    for (const issue of group.issues ?? []) {
      out.push({ ...issue, stage: group.stage ?? issue.stage ?? null });
    }
  }
  for (const issue of data.unstaged ?? []) {
    out.push({ ...issue, stage: issue.stage ?? null });
  }
  return out;
}

function groupsOf(issues) {
  const stages = [
    ...new Set(
      issues.map((issue) => issue.stage).filter((stage) => stage != null),
    ),
  ];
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

function labelsOf(issue) {
  return (issue.labels ?? []).map((label) => label.name ?? label);
}

export function buildPlan(data, options = {}) {
  const resolved = new Set(options.resolved ?? []);
  const issues = normalize(data);
  if (issues.length === 0)
    throw new Error("没有子票：检查输入是否来自 multica issue children");

  const byId = new Map(issues.map((issue) => [issue.identifier, issue]));
  const rows = [];
  let earlierSatisfied = true;

  for (const group of groupsOf(issues)) {
    for (const issue of group.issues) {
      const blockers = blockersOf(issue);
      const internal = blockers.filter((key) => byId.has(key));
      const external = blockers.filter(
        (key) => !byId.has(key) && !resolved.has(key),
      );
      const unmet = internal.filter((key) => !satisfied(byId.get(key)));
      const notes = [];

      let verdict;
      if (issue.status === "done" || issue.status === "cancelled") {
        verdict = "done";
      } else if (issue.status === "in_review") {
        verdict = "review";
        notes.push("待人工验收");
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
    earlierSatisfied &&= group.issues.every(satisfied);
  }

  const counts = rows.reduce((sum, row) => {
    sum[row.verdict] = (sum[row.verdict] ?? 0) + 1;
    return sum;
  }, {});
  const next = rows.find((row) => row.verdict === "ready")?.identifier ?? null;
  return { rows, counts, next };
}

function main(argv) {
  const file = argv[2];
  if (file === undefined) {
    process.stderr.write(
      "用法: node plan.mjs <children.json> [--resolved HERD-N]...\n" +
        "先从 multica issue children <PARENT> --output json 生成输入。\n",
    );
    return 2;
  }

  const resolved = [];
  for (let index = 3; index < argv.length; index += 1) {
    if (argv[index] !== "--resolved" || argv[index + 1] === undefined) {
      process.stderr.write(`未知参数：${argv[index]}\n`);
      return 2;
    }
    resolved.push(argv[index + 1]);
    index += 1;
  }

  let plan;
  try {
    plan = buildPlan(JSON.parse(readFileSync(file, "utf8")), { resolved });
  } catch (error) {
    process.stderr.write(`读取失败：${error.message}\n`);
    return 2;
  }

  process.stdout.write("序号  阶段  票         状态         判定     说明\n");
  plan.rows.forEach((row, index) => {
    const stage = row.stage == null ? "-" : `s${row.stage}`;
    const cells = [
      String(index + 1).padStart(2),
      stage.padEnd(4),
      row.identifier.padEnd(9),
      row.status.padEnd(11),
      row.verdict.padEnd(7),
      row.notes || "-",
    ];
    process.stdout.write(`${cells.join("  ")}\n`);
  });

  const order = ["ready", "waiting", "triage", "blocked", "review", "done"];
  const summary = order
    .filter((key) => plan.counts[key] > 0)
    .map((key) => `${key} ${plan.counts[key]}`)
    .join(" / ");
  process.stdout.write(`\n${summary}\n`);
  process.stdout.write(`next: ${plan.next ?? "无（等待前置或分诊）"}\n`);
  return 0;
}

if (process.argv[1] && process.argv[1].endsWith("plan.mjs")) {
  process.exitCode = main(process.argv);
}
