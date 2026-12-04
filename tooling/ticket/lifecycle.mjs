// 单票生命周期：start → 实现、提交、写证据 → close --in-review → 统一全量验收 → close → land → cleanup。
// 每步先读现状、已完成的跳过，可安全重跑；前置不满足抛 Blocked，stderr 写下一步。
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { checkProof, quickCheckProof } from "../check/check.mjs";
import { auditTicket, formatAudit } from "./audit.mjs";
import {
  checkEvidence,
  evidenceTemplate,
  formatPlaywrightSummary,
  headingOf,
  renderEvidence,
  unverified,
} from "./evidence.mjs";
import {
  MAIN_BRANCH,
  currentBranch,
  dirtyPaths,
  git,
  headSha,
  isAncestor,
  listPaths,
  localBranches,
  mainRoot,
  ticketCommits,
  toplevel,
  worktreeOf,
} from "./git.mjs";
import { applyVerdicts, blockersOf, criteriaOf, startProblems } from "./issue.mjs";
import { hasState, loadState, removeState, saveState } from "./pipeline/state.mjs";
import { designPreflight, ticketPreflight } from "./preflight.mjs";
import { leftoversOf, processTable } from "./processes.mjs";
import { childrenOf, parentOf } from "./tracker.mjs";

export class Blocked extends Error {}

const WORKTREE_MANAGER = ".agents/skills/worktree/worktree-manager.sh";

/** 证据文件：<检出根>/.scratch/ticket/<ID>/evidence.md（.scratch 已 gitignore）。 */
export function evidencePath(dir, id) {
  return join(dir, ".scratch", "ticket", id, "evidence.md");
}

/** 只校验证据，不检查质量门、不更改票面。 */
export function validateEvidence(id, { cwd, tracker, blocked = false }) {
  const dir = toplevel(cwd);
  const file = evidencePath(dir, id);
  if (!existsSync(file)) throw new Blocked(`没有证据文件 ${file}；先跑 start 生成模板`);
  const issue = tracker.get(id);
  const parent = parentOf(tracker, issue);
  const siblings = parent ? childrenOf(tracker, parent).map((child) => child.identifier) : [];
  const { problems } = checkEvidence(readFileSync(file, "utf8"), {
    id,
    criteria: criteriaOf(issue.description),
    siblings,
    blocked,
  });
  if (problems.length)
    throw new Blocked(`证据 ${file} 要改：\n${problems.map((line) => `- ${line}`).join("\n")}`);
  return `✓ ${id} 证据格式通过：${file}`;
}

export function branchFor(id) {
  return `feat/${id.toLowerCase()}`;
}

function defaultCreateWorktree(root, branch) {
  const out = execFileSync("bash", [join(root, WORKTREE_MANAGER), "create", branch, MAIN_BRANCH], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  return out.trim().split("\n").at(-1);
}

function defaultRemoveWorktree(root, dir) {
  execFileSync("bash", [join(root, WORKTREE_MANAGER), "remove", dir], {
    cwd: root,
    stdio: ["ignore", 2, 2],
  });
}

function defaultInstall(dir) {
  execFileSync("pnpm", ["install", "--frozen-lockfile"], { cwd: dir, stdio: ["ignore", 2, 2] });
}

function blockerStatuses(tracker, issue) {
  const statuses = new Map();
  for (const key of blockersOf(issue)) {
    try {
      statuses.set(key, tracker.get(key).status);
    } catch {
      statuses.set(key, undefined);
    }
  }
  return statuses;
}

/**
 * 核开工前置 → 准备检出 → 置 in_progress → 生成证据模板。返回检出根目录。
 * here：在当前检出（非 main 分支）上做，流水线子票共用父票 worktree 时用。
 */
export function start(
  id,
  {
    cwd,
    tracker,
    here = false,
    boards = [],
    createWorktree = defaultCreateWorktree,
    install = defaultInstall,
    log = () => {},
  },
) {
  const issue = tracker.get(id);
  const problems = startProblems(issue, blockerStatuses(tracker, issue));
  if (problems.length > 0) {
    throw new Blocked(`${id} 不能开工：\n${problems.map((line) => `- ${line}`).join("\n")}`);
  }

  const reportPreflight = (root) => {
    const { boards: mentioned, plan, designReview } = ticketPreflight(root, issue);
    const affected = [...new Set([...boards, ...mentioned])];
    if (affected.length) log(designPreflight(root, affected).trimEnd());
    else if (designReview)
      log(
        "请从设计索引定位受影响的画板，再用 ticket pipeline preflight <票号> <画板名> 查参考图。",
      );
    const needsPlan = plan || affected.length > 0;
    if (needsPlan) log("请在开工证据中记下对照的采集人、可用时间及所需设备或参考图。");
    return needsPlan;
  };

  if (tracker.dryRun) {
    reportPreflight(toplevel(cwd));
    // dry-run 只核前置并报出将做的事，不建 worktree、不写模板。
    const planned = here
      ? toplevel(cwd)
      : (worktreeOf(mainRoot(cwd), ticketBranch(mainRoot(cwd), id)) ??
        `<新建 worktree ${ticketBranch(mainRoot(cwd), id)}>`);
    if (issue.status !== "in_progress") tracker.setStatus(id, "in_progress");
    log(`[dry-run] 检出 ${planned}；证据模板 ${evidencePath(planned, id)}`);
    return planned;
  }

  let dir;
  if (here) {
    dir = toplevel(cwd);
    if (currentBranch(dir) === MAIN_BRANCH) {
      throw new Blocked(`--here 不能在 ${MAIN_BRANCH} 上开工；切到票分支或去掉 --here`);
    }
  } else {
    const root = mainRoot(cwd);
    const branch = ticketBranch(root, id);
    dir = worktreeOf(root, branch);
    if (dir) log(`复用 worktree ${dir}`);
    else dir = createWorktree(root, branch);
    if (!existsSync(join(dir, "node_modules"))) install(dir);
  }

  const plan = reportPreflight(dir);
  if (issue.status !== "in_progress") tracker.setStatus(id, "in_progress");

  const file = evidencePath(dir, id);
  if (!existsSync(file)) {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, evidenceTemplate(id, criteriaOf(issue.description), { plan }));
    log(`证据模板 ${file}`);
  }
  return dir;
}

const LOCAL_STATUS = { done: "done", in_review: "review", blocked: "blocked" };

/**
 * 提交范围的起点。父票有流水线状态时用规划时记下的 base：先 land 再 close（或复核）时，
 * 子票提交已在 main 上，`main..HEAD` 会是空的。其余票用 main。
 */
function commitBase(dir, id) {
  return hasState(dir, id) ? loadState(dir, id).base : MAIN_BRANCH;
}

/**
 * 收尾：核工作区、提交、check 记录、证据 → 回写验收框 → 发证据评论 → 推状态 → 放行流水线 → 复核。
 * @returns {{text: string, exitCode: number}}
 */
export function close(
  id,
  {
    cwd,
    tracker,
    inReview = false,
    blocked = /** @type {string | null} */ (null),
    processes = processTable,
    fastCheck = runFastCheck,
  },
) {
  const dir = toplevel(cwd);
  const branch = currentBranch(dir);
  if (branch === MAIN_BRANCH) throw new Blocked(`在票分支上收尾，不在 ${MAIN_BRANCH} 上`);

  // 最终完成要求全量凭据；中间待验允许快档，外部阻塞允许尚未动手。
  const proof = checkProof(dir);
  if (!proof.ok && !blocked && !inReview)
    throw new Blocked(`${proof.reason}；先提交本票改动，再跑 pnpm check:full`);
  const quickReview = !proof.ok && !blocked && inReview;
  if (quickReview && dirtyPaths(dir).length > 0) throw new Blocked(proof.reason);

  const issue = tracker.get(id);
  const parent = parentOf(tracker, issue);
  const siblings = parent ? childrenOf(tracker, parent).map((child) => child.identifier) : [];
  const ownChildren = childrenOf(tracker, id).map((child) => child.identifier);
  const base = commitBase(dir, id);
  const commits = ticketCommits(dir, [id, ...ownChildren], base);
  if (commits.length === 0 && !blocked) {
    throw new Blocked(
      `${base === MAIN_BRANCH ? MAIN_BRANCH : base.slice(0, 8)}..HEAD 没有标题含 ${id} 的提交；按 commit skill 提交，标题带 (${id})`,
    );
  }

  const file = evidencePath(dir, id);
  if (!existsSync(file)) throw new Blocked(`没有证据文件 ${file}；先跑 start 生成模板`);
  const content = readFileSync(file, "utf8");
  const { problems, verdicts } = checkEvidence(content, {
    id,
    criteria: criteriaOf(issue.description),
    siblings,
    blocked: Boolean(blocked),
  });
  if (problems.length > 0) {
    throw new Blocked(`证据 ${file} 要改：\n${problems.map((line) => `- ${line}`).join("\n")}`);
  }

  const open = unverified(verdicts);
  let status = "done";
  if (blocked) status = "blocked";
  else if (inReview) status = "in_review";
  else if (open.length > 0) {
    throw new Blocked(
      `还有未验证的验收标准：\n${open.map((line) => `- ${line}`).join("\n")}\n` +
        "要人验就加 --in-review，外部卡住就加 --blocked <原因>",
    );
  }

  // 中间放行只跑快档；已有同 tree 绿色快档记录时直接复用，dry-run 不触发真实检查；最终 done 仍要求全量凭据。
  const quickProof = quickReview ? quickCheckProof(dir) : { ok: false, reason: "" };
  if (quickReview && !quickProof.ok && !tracker.dryRun) {
    const before = headSha(dir);
    if (!fastCheck(dir)) throw new Blocked("pnpm check 未通过，不能中间放行");
    if (headSha(dir) !== before || dirtyPaths(dir).length > 0)
      throw new Blocked("pnpm check 期间代码变化；提交后重新收尾");
  }

  const current = issue.description ?? "";
  const description = applyVerdicts(current, verdicts);
  if (description !== current) tracker.setDescription(id, description);

  let comment = renderEvidence(content, {
    id,
    branch,
    commits,
    check: proof.ok ? proof.record : null,
    quickCheck: quickReview,
  });
  if (blocked) comment = comment.replace(headingOf(id), `${headingOf(id)}\n\n- 阻塞：${blocked}`);
  const posted = tracker
    .comments(id)
    .some((existing) => existing.content.trim() === comment.trim());
  if (!posted) tracker.addComment(id, comment);

  if (issue.status !== status) tracker.setStatus(id, status);

  const lines = [
    `${id} → ${status}${commits[0] ? `（${commits[0].sha}）` : ""}`,
    ...(quickReview && quickProof.ok
      ? [`复用 pnpm check 记录（tree ${quickProof.record.tree.slice(0, 10)}）`]
      : []),
    ...(quickReview && !quickProof.ok && tracker.dryRun
      ? ["未命中 pnpm check 缓存（正式收尾时将运行 pnpm check）"]
      : []),
    ...formatPlaywrightSummary(proof.ok ? proof.record.playwright : undefined),
  ];
  if (parent && hasState(dir, parent)) {
    const state = loadState(dir, parent);
    const ticket = state.tickets.find((item) => item.id === id);
    if (ticket && !tracker.dryRun) {
      ticket.status = LOCAL_STATUS[status];
      ticket.commit = headSha(dir, true);
      saveState(dir, parent, state);
      lines.push(`流水线 ${parent}：${id} 记为 ${ticket.status}`);
    }
  }
  if (tracker.dryRun)
    return { text: `${lines.join("\n")}\n（dry-run：未写 tracker，跳过复核）\n`, exitCode: 0 };

  const receipt = `${lines.join("\n")}\nMultica 收票写入已完成。\n\n`;
  try {
    const report = audit(id, { cwd: dir, tracker, processes });
    return {
      text: `${receipt}收尾复核${report.exitCode === 0 ? "通过" : "有待处理项"}\n${report.text}`,
      exitCode: report.exitCode,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { text: `${receipt}收尾复核未能执行，请重跑 audit。\n${message}\n`, exitCode: 1 };
  }
}

/** 只在执行会话所在的 worktree 里查残留进程；主检出上跑着大佬自己的进程，不查。 */
function leftoversIn(dir, processes) {
  if (dir === mainRoot(dir)) return;
  return leftoversOf(processes(), { dir, self: process.pid });
}

/** 只读复核。processes 读本机进程表，测试可换成固定表。 */
export function audit(id, { cwd, tracker, processes = processTable }) {
  const dir = toplevel(cwd);
  const issue = tracker.get(id);
  const parent = parentOf(tracker, issue);
  const ownChildren = childrenOf(tracker, id).map((child) => child.identifier);
  return formatAudit(
    auditTicket({
      id,
      issue,
      comments: tracker.comments(id),
      commits: ticketCommits(dir, [id, ...ownChildren], commitBase(dir, id)),
      dirty: dirtyPaths(dir),
      siblings: parent ? childrenOf(tracker, parent).map((child) => child.identifier) : [],
      leftovers: leftoversIn(dir, processes),
    }),
  );
}

function branchesOf(root, id) {
  const base = branchFor(id);
  return localBranches(root).filter((branch) => branch === base || branch.startsWith(`${base}-`));
}

/** start 用：已有唯一的 `feat/sigo-<n>[-*]` 就复用，没有就用 `feat/sigo-<n>`，多个则停。 */
function ticketBranch(root, id) {
  const matches = branchesOf(root, id);
  if (matches.length > 1) {
    throw new Blocked(`多个分支对应 ${id}：${matches.join("、")}；先清理多余的分支`);
  }
  return matches[0] ?? branchFor(id);
}

/** land / cleanup 用：票号对应的本地分支必须唯一存在。 */
export function resolveBranch(root, id, given) {
  if (given) return given;
  const matches = branchesOf(root, id);
  if (matches.length !== 1) {
    const base = branchFor(id);
    throw new Blocked(
      matches.length === 0
        ? `找不到 ${base} 或 ${base}-* 分支；用 --branch 指定`
        : `多个分支对应 ${id}：${matches.join("、")}；用 --branch 指定`,
    );
  }
  return matches[0];
}

/** 在主检出把票分支 ff 合入 main。要求票分支的代码树有绿的 check 记录。 */
/** 分支没有 pnpm check:full 记录时的兜底：在票分支的检出上跑快档 `pnpm check`。 */
function runFastCheck(dir) {
  const result = spawnSync("pnpm", ["check"], { cwd: dir, stdio: "inherit", env: process.env });
  return result.status === 0;
}

export function land(id, { cwd, branch: given, fastCheck: check = runFastCheck }) {
  const root = mainRoot(cwd);
  const branch = resolveBranch(root, id, given);
  if (currentBranch(root) !== MAIN_BRANCH) {
    throw new Blocked(`主检出不在 ${MAIN_BRANCH} 上（${currentBranch(root)}）`);
  }
  const dirty = dirtyPaths(root);
  if (dirty.length > 0) throw new Blocked(`主检出不干净：${listPaths(dirty)}`);
  const proof = checkProof(root, branch);
  if (!proof.ok && !quickCheckProof(root, branch).ok) {
    // 只认 pnpm check:full 的记录太严：没有记录时在票分支的检出上跑快档 pnpm check，绿也放行。
    const dir = worktreeOf(root, branch) ?? root;
    if (!check(dir)) throw new Blocked(`${proof.reason}，pnpm check 也未通过；先在票分支上跑绿`);
  }
  if (!isAncestor(root, MAIN_BRANCH, branch)) {
    throw new Blocked(
      `${branch} 不能 ff 到 ${MAIN_BRANCH}；在票分支上 rebase ${MAIN_BRANCH} 后重跑 pnpm check:full`,
    );
  }
  git(root, ["merge", "--ff-only", branch]);
  return `${branch} 已 ff 合入 ${MAIN_BRANCH}（${headSha(root, true)}）`;
}

/** 票分支已在 main 上：证据移回主检出 → 删 worktree → 删分支 → 删流水线状态。 */
export function cleanup(
  id,
  { cwd, branch: given, now = () => new Date(), removeWorktree = defaultRemoveWorktree },
) {
  const root = mainRoot(cwd);
  const branch = resolveBranch(root, id, given);
  if (currentBranch(root) !== MAIN_BRANCH) {
    throw new Blocked(`主检出不在 ${MAIN_BRANCH} 上（${currentBranch(root)}）；切回后再清理`);
  }
  if (!isAncestor(root, branch, MAIN_BRANCH)) {
    throw new Blocked(`${branch} 还没合入 ${MAIN_BRANCH}；先 land`);
  }
  const lines = [];
  const dir = worktreeOf(root, branch);
  if (dir === root) throw new Blocked(`${branch} 检出在主检出上；先切回 ${MAIN_BRANCH}`);
  if (dir) {
    const from = join(dir, ".scratch", "ticket");
    if (existsSync(from)) {
      const to = join(
        root,
        ".scratch",
        "ticket-archive",
        `${branch.replaceAll("/", "-")}-${now().toISOString().replaceAll(":", "")}`,
      );
      mkdirSync(join(to, ".."), { recursive: true });
      renameSync(from, to);
      lines.push(`证据移到 ${to}`);
    }
    removeWorktree(root, dir);
    lines.push(`已删 worktree ${dir}`);
  }
  git(root, ["branch", "-d", branch]);
  lines.push(`已删分支 ${branch}`);
  if (hasState(root, id)) {
    removeState(root, id);
    lines.push(`已删流水线状态 ${id}`);
  }
  return lines.join("\n");
}
