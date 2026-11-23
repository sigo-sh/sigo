// plan 排序 / next 选票的纯函数：只吃 tracker.mjs 的规整形状与状态文件，不碰 CLI、git、文件系统。
//
//   planTickets(parentData, previous) → 状态文件的 tickets（blocked-by 拓扑排序、同层按 stage 再按票号 + 分类 + 保留编排者字段）
//   nextReport(tickets, inBranch)     → { text, exitCode }；inBranch(id) 判断流水线外的阻塞票是否已进当前分支
//                                       stage 闸：更早 stage 有非 done 的票（含 skip）就不开本 stage（docs/agents/issue-tracker.md「Frontier」）
//   gateTargets({ parent, issues, state }) → { targets, skipped }：合入闸 AC 该勾哪些票（tick-gate 用）
//   refreshCommits(tickets, log, subjects) → { tickets, lines, missing }；合 develop 时子票提交被 rebase，
//                                       按票号标题在目标分支的 log 上重查 done 票的提交号

import { matchTicketCommits } from "./commits.mjs";

const num = (id) => Number(id.split("-").pop());

/** tracker 侧已关闭（完成或取消）。 */
const isClosed = (child) => child.statusCategory === "done" || child.statusCategory === "cancelled";

function topoSort(children) {
  const ids = new Set(children.map((child) => child.id));
  const indegree = new Map(children.map((child) => [child.id, 0]));
  for (const child of children)
    for (const blocker of child.blockers)
      if (ids.has(blocker)) indegree.set(child.id, indegree.get(child.id) + 1);
  const byId = new Map(children.map((child) => [child.id, child]));
  const order = [];
  const ready = children.filter((child) => indegree.get(child.id) === 0).map((child) => child.id);
  // 同层先按 stage（未分 stage 排最后），再按票号
  const stageOf = (id) => byId.get(id).stage ?? Number.POSITIVE_INFINITY;
  while (ready.length > 0) {
    ready.sort((a, b) => stageOf(a) - stageOf(b) || num(a) - num(b));
    const id = ready.shift();
    order.push(id);
    for (const child of children)
      if (child.blockers.includes(id)) {
        indegree.set(child.id, indegree.get(child.id) - 1);
        if (indegree.get(child.id) === 0) ready.push(child.id);
      }
  }
  if (order.length !== children.length) {
    const cyclic = children.filter((child) => !order.includes(child.id)).map((child) => child.id);
    throw new Error(`blocked-by 有环：${cyclic.join(", ")}`);
  }
  return order.map((id) => byId.get(id));
}

function classify(child) {
  if (isClosed(child)) return "done";
  if (/^设计稿|^design[:：]/i.test(child.title)) return "design";
  if (child.labels.includes("ready-for-human")) return "skip";
  return "pending";
}

export function planTickets(parentData, previous) {
  const prior = new Map((previous?.tickets ?? []).map((ticket) => [ticket.id, ticket]));
  return topoSort(parentData.children).map((child) => {
    const old = prior.get(child.id) ?? {};
    // 编排者核完置 done、tracker 停在 in_review（交人验收，ADR-0314）的票，流水线内仍算 done
    const handedOff = old.status === "done" && child.statusCategory === "in_review";
    const status =
      isClosed(child) || handedOff
        ? "done"
        : old.status && old.status !== "done"
          ? old.status
          : classify(child);
    return {
      id: child.id,
      title: child.title,
      // tracker 侧状态名（展示用）；旧状态文件的 linearState 字段在下一次 plan / next 时被本字段取代
      trackerState: child.stateName,
      stage: child.stage,
      labels: child.labels,
      blockers: child.blockers,
      status,
      model: old.model ?? null,
      pane: old.pane ?? null,
      agent: old.agent ?? null,
      commit: old.commit ?? null,
      note: old.note ?? null,
    };
  });
}

export function nextReport(tickets, inBranch) {
  const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  const running = tickets.find((ticket) => ticket.status === "running");
  if (running)
    return { text: `${running.id} 仍在 running（pane ${running.pane ?? "?"}）\n`, exitCode: 1 };
  const waiting = [];
  for (const ticket of tickets) {
    // tracker 侧 in_progress 的票照样可能被返回：那是流水线自己开工后中断的票，这里就是续跑入口
    if (ticket.status !== "pending" && ticket.status !== "design") continue;
    const unmet = ticket.blockers.filter((id) => {
      const inner = byId.get(id);
      return inner ? inner.status !== "done" : !inBranch(id);
    });
    // stage 闸（Multica）：更早 stage 的票全部 done 才轮到本 stage；未分 stage 的票不受约束
    if (ticket.stage != null)
      for (const earlier of tickets)
        if (earlier.stage != null && earlier.stage < ticket.stage && earlier.status !== "done")
          unmet.push(earlier.id);
    if (unmet.length > 0) {
      waiting.push(`${ticket.id} 等 ${unmet.join(", ")}`);
      continue;
    }
    return {
      text: `${ticket.id}\t${ticket.status}\t${ticket.model ?? "-"}\t${ticket.title}\n`,
      exitCode: 0,
    };
  }
  if (waiting.length > 0)
    return { text: `没有可开工的票，都卡在前置上：\n${waiting.join("\n")}\n`, exitCode: 1 };
  return { text: "全部完成\n", exitCode: 3 };
}

/**
 * done 票的 commit 刷新成目标分支上的提交号（子票提交合 develop 前被 rebase，状态文件里记的是旧 sha）。
 * log = `git log --no-merges --format=%h%x09%H%x09%s <ref>`（新的在前）；
 * subjects = 旧 sha → 标题（本地还解析得到的才有）。同标题的那条优先——票有多条提交时认回原先记的那一条；
 * 旧 sha 解析不到或标题对不上，取该票最新一条。目标分支上找不到该票提交 → 保留旧值、记进 missing。
 */
export function refreshCommits(tickets, log, subjects = new Map()) {
  const lines = [];
  const missing = [];
  const refreshed = tickets.map((ticket) => {
    if (ticket.status !== "done") return ticket;
    const commits = matchTicketCommits(ticket.id, log);
    if (commits.length === 0) {
      // 没有仓库提交的票（纯 tracker 票）本来就没记 commit，不算缺
      if (ticket.commit) {
        missing.push(ticket.id);
        lines.push(
          `${ticket.id}  ✗ 目标分支上没有标题带票号的提交，保留 ${ticket.commit.slice(0, 9)}`,
        );
      }
      return ticket;
    }
    const oldSubject = ticket.commit ? subjects.get(ticket.commit) : undefined;
    const picked = commits.find((commit) => commit.subject === oldSubject) ?? commits[0];
    const unchanged =
      ticket.commit != null &&
      (picked.full.startsWith(ticket.commit) || ticket.commit.startsWith(picked.full));
    lines.push(
      unchanged
        ? `${ticket.id}  = ${picked.short}`
        : `${ticket.id}  ${(ticket.commit ?? "-").slice(0, 9)} → ${picked.short}  ${picked.subject}`,
    );
    return unchanged ? ticket : { ...ticket, commit: picked.full };
  });
  return { tickets: refreshed, lines, missing };
}

/** tracker 上这些状态的子票没随分支合入：合入闸 AC 不归它们勾。 */
const GATE_SKIP_TRACKER = new Set(["blocked", "backlog", "cancelled"]);

/**
 * 合入闸该勾哪些票。父票恒勾；子票要随本分支合入才勾——
 * 状态文件在时须是 done（skip / blocked / design 等都不算），tracker 上不能是 blocked / backlog / cancelled。
 * @param {{ parent: string, issues: { id: string, status: string }[], state: { tickets: { id: string, status: string }[] } | null }} input
 * @returns {{ targets: string[], skipped: { id: string, reason: string }[] }}
 */
export function gateTargets({ parent, issues, state }) {
  const pipelineStatus = new Map((state?.tickets ?? []).map((t) => [t.id, t.status]));
  const targets = [];
  const skipped = [];
  for (const { id, status } of issues) {
    if (id === parent) {
      targets.push(id);
      continue;
    }
    const inPipeline = pipelineStatus.get(id);
    if (state && inPipeline !== "done")
      skipped.push({ id, reason: `状态文件里是 ${inPipeline ?? "缺席"}，不随本分支合入` });
    else if (GATE_SKIP_TRACKER.has(status))
      skipped.push({ id, reason: `tracker 上是 ${status}，不随本分支合入` });
    else targets.push(id);
  }
  return { targets, skipped };
}
