#!/usr/bin/env node
// multica-advance.mjs — 放行 frontier（ADR-0315）：把「能开工」的票从 backlog 推到 todo。
//
// 规则（docs/agents/issue-tracker.md「状态 = 能不能开工」）：
//   - 子票：父票最早一个未完成 stage 里、状态 backlog、带 ready-* 或 wayfinder:<非 map> 标签的票 → todo；
//     unstaged 子票不受 stage 约束，同样按标签判。带 needs-* 的不动（还没分诊）。
//   - 父票：任一子票已开工（进行中 / 审核中 / 已阻塞 / 已完成）而父票仍在 backlog / todo → in_progress（--no-start，
//     父票负责人是编排者，不因此起跑）。
//   - 没有父票也没有子票的独立票不碰：它们在 backlog 里带 ready-* 就是被刻意搁置的。
//
// 推 todo 不加 --no-start：负责人是 agent 时进 todo 就开跑，这正是「能开工」的含义。
//
// 用法：
//   node scripts/multica-advance.mjs <父票 SIG-n> [...]   只算这些父票
//   node scripts/multica-advance.mjs --all               项目内全部有开放子票的父票
//   加 --dry-run 只打印计划不写
//   node scripts/multica-advance.mjs --self-test          纯函数红绿环（进 CI fixtures job）
//
// 谁调：ticket-pipeline 的 close.mjs 收尾后对本票父票跑一次；子票被取消、或手动推 done 后，手动跑一次。
import { listProjectIssues, multicaJson, multicaRun } from "./multica-cli.mjs";

const CLOSED = new Set(["done", "cancelled"]);
const NOT_STARTED = new Set(["backlog", "todo"]);

const labelNames = (issue) => (issue.labels ?? []).map((l) => (typeof l === "string" ? l : l.name));

/** 票是否「规格齐、可接手」：ready-* 或 wayfinder 决策票；needs-* / 无执行模式的不算。 */
export function isReady(issue) {
  const names = labelNames(issue);
  if (names.some((n) => n === "needs-triage" || n === "needs-info")) return false;
  return names.some(
    (n) =>
      n === "ready-for-agent" ||
      n === "ready-for-human" ||
      (n.startsWith("wayfinder:") && n !== "wayfinder:map"),
  );
}

/**
 * 纯函数：给父票与 `issue children --output json` 的结果，算出要做的写操作。
 * @returns {{ promote: string[], parentToInProgress: boolean }}
 */
export function planAdvance(parent, children) {
  const stages = [...(children.stages ?? [])].sort((a, b) => a.stage - b.stage);
  const frontierStage = stages.find((s) => s.issues.some((i) => !CLOSED.has(i.status_category)));
  const candidates = [...(frontierStage?.issues ?? []), ...(children.unstaged ?? [])];
  const promote = candidates
    .filter((i) => i.status === "backlog" && isReady(i))
    .map((i) => i.identifier);

  const all = [...stages.flatMap((s) => s.issues), ...(children.unstaged ?? [])];
  const anyStarted = all.some(
    (i) => !NOT_STARTED.has(i.status_category) && i.status_category !== "cancelled",
  );
  const parentToInProgress = anyStarted && NOT_STARTED.has(parent.status_category ?? parent.status);
  return { promote, parentToInProgress };
}

function advance(parentId, { dryRun }) {
  const parent = multicaJson(["issue", "get", parentId]);
  const children = multicaJson(["issue", "children", parentId]);
  const { promote, parentToInProgress } = planAdvance(parent, children);
  const id = parent.identifier ?? parentId;
  for (const child of promote) {
    process.stdout.write(`${id}: ${child} backlog → todo\n`);
    if (!dryRun) multicaRun(["issue", "status", child, "todo"]);
  }
  if (parentToInProgress) {
    process.stdout.write(`${id}: 父票 → in_progress（已有子票开工）\n`);
    if (!dryRun) multicaRun(["issue", "status", id, "in_progress", "--no-start"]);
  }
  if (promote.length === 0 && !parentToInProgress) process.stdout.write(`${id}: 无变化\n`);
}

function openParents() {
  const issues = listProjectIssues();
  const byId = new Map(issues.map((i) => [i.id, i]));
  const parents = new Set();
  for (const i of issues) {
    if (!i.parent_issue_id || CLOSED.has(i.status_category)) continue;
    const p = byId.get(i.parent_issue_id);
    if (p && !CLOSED.has(p.status_category)) parents.add(p.identifier);
  }
  return [...parents].sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
}

function selfTest() {
  const assert = (cond, msg) => {
    if (!cond) {
      process.stderr.write(`✗ ${msg}\n`);
      process.exit(1);
    }
    process.stdout.write(`✓ ${msg}\n`);
  };
  const t = (identifier, status, labels, status_category = status) => ({
    identifier,
    status,
    status_category,
    labels,
  });
  const RFA = ["feat", "ready-for-agent"];

  // stage 1 有未完成 → 只放行 stage 1 的 backlog ready 票；stage 2 不动
  let r = planAdvance(
    { status: "todo" },
    {
      stages: [
        {
          stage: 1,
          issues: [t("SIG-1", "backlog", RFA), t("SIG-2", "done", RFA), t("SIG-3", "todo", RFA)],
        },
        { stage: 2, issues: [t("SIG-4", "backlog", RFA)] },
      ],
      unstaged: [],
    },
  );
  assert(r.promote.join() === "SIG-1", "最早未完成 stage 的 backlog ready 票放行，后续 stage 不动");
  assert(r.parentToInProgress, "有子票已完成 ⇒ 父票进 in_progress");

  // stage 1 全关 → stage 2 放行；needs-* 与 map 不放行；unstaged 照标签放行
  r = planAdvance(
    { status: "in_progress", status_category: "in_progress" },
    {
      stages: [
        { stage: 1, issues: [t("SIG-1", "done", RFA), t("SIG-2", "cancelled", RFA)] },
        {
          stage: 2,
          issues: [
            t("SIG-4", "backlog", ["ready-for-human", "feat"]),
            t("SIG-5", "backlog", ["needs-triage", "bug"]),
            t("SIG-6", "backlog", ["wayfinder:grilling"]),
          ],
        },
      ],
      unstaged: [t("SIG-7", "backlog", ["wayfinder:map"]), t("SIG-8", "backlog", RFA)],
    },
  );
  assert(
    r.promote.join() === "SIG-4,SIG-6,SIG-8",
    "stage 收齐后放行下一 stage；needs-* / wayfinder:map 不放行；unstaged 照标签",
  );
  assert(!r.parentToInProgress, "父票已在 in_progress ⇒ 不重复推");

  // 全部未开工 → 父票不动；带 needs-info 的 ready 票不放行
  r = planAdvance(
    { status: "backlog" },
    {
      stages: [{ stage: 1, issues: [t("SIG-1", "backlog", ["ready-for-agent", "needs-info"])] }],
      unstaged: [],
    },
  );
  assert(r.promote.length === 0, "needs-* 优先：同时带 ready-* 也不放行");
  assert(!r.parentToInProgress, "没有子票开工 ⇒ 父票不进 in_progress");

  // 全部关闭 → 无 frontier
  r = planAdvance(
    { status: "in_progress" },
    { stages: [{ stage: 1, issues: [t("SIG-1", "done", RFA)] }] },
  );
  assert(r.promote.length === 0, "全部 stage 关闭 ⇒ 没有可放行的票");
}

const args = process.argv.slice(2);
if (args.includes("--self-test")) {
  selfTest();
} else {
  const dryRun = args.includes("--dry-run");
  const ids = args.includes("--all") ? openParents() : args.filter((a) => /^SIG-\d+$/.test(a));
  if (ids.length === 0) {
    process.stderr.write(
      "用法：multica-advance.mjs <SIG-n ...> | --all [--dry-run] | --self-test\n",
    );
    process.exit(2);
  }
  for (const id of ids) advance(id, { dryRun });
}
