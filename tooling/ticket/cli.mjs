#!/usr/bin/env node
// Sigo 票务 CLI：单票生命周期 + 流水线状态。tracker 写操作、git 合入、状态推进都在这里，agent 只做判断。
//
//   check                                   跑整份质量门并按代码树记录结果（pnpm check:full 即此命令）
//   show    <ID>                            只读一张票（自动解析 sigo 工作区），stdout 为 JSON
//   evidence <ID> [--blocked]               只读校验证据格式，不检查质量门、不写 tracker
//   start   <ID> [--here] [--dry-run] [--board <画板名>]…       核前置 → 建/复用 worktree feat/sigo-<n> → in_progress → 证据模板；stdout 只有检出路径
//   close   <ID> [--in-review | --blocked <原因>] [--dry-run]
//                                           核提交、检查、证据 → 勾验收框 → 证据评论 → 状态 → 放行流水线 → 复核
//                                           in-review 可用快档中间放行；最终 done 仍需完整 check 记录
//   audit   <ID>                            只读复核，✗ 附补发
//   land    <ID> [--branch <分支>]          主检出上把票分支 ff 合入 main（要求该代码树 check 全绿）
//   cleanup <ID> [--branch <分支>]          已合入：证据归档到主检出 → 删 worktree、分支、流水线状态
//   pipeline plan  <PARENT> [--resolved SIGO-N]...   从 tracker 规划并建立/刷新流水线状态
//   pipeline show  <PARENT>
//   pipeline changes <PARENT>                列出标题引用其他票的提交
//   pipeline next  <PARENT>                 各线下一张可开工的票；全部完成时输出「全部完成」
//   pipeline set   <PARENT> <ID> key=value...
//   pipeline ready <PARENT> <ID>            前置已放行退出 0，否则 1（排队会话轮询用）
//
// 退出码：0 成功；1 停点（stderr 写下一步）或复核有 ✗；2 用法错。
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { runCheck } from "../check/check.mjs";
import { git } from "./git.mjs";
import { isTicketId, parentWarnings } from "./issue.mjs";
import { audit, Blocked, cleanup, close, land, start, validateEvidence } from "./lifecycle.mjs";
import {
  applySet,
  crossTicketCommits,
  isReleased,
  pickNext,
  renderTable,
} from "./pipeline/pipeline.mjs";
import { loadState, refreshState, saveState, StateError, stateFile } from "./pipeline/state.mjs";
import { designPreflight, isBoardName } from "./preflight.mjs";
import { createTracker } from "./tracker.mjs";

const USAGE = `用法：
  ticket check
  ticket show <ID>
  ticket evidence <ID> [--blocked]
  ticket start <ID> [--here] [--dry-run] [--board <画板名>]…
  ticket close <ID> [--in-review | --blocked <原因>] [--dry-run]
  ticket audit <ID>
  ticket land|cleanup <ID> [--branch <分支>]
  ticket pipeline plan <PARENT> [--resolved SIGO-N]...
  ticket pipeline show|next <PARENT>
  ticket pipeline changes <PARENT>
  ticket pipeline preflight <PARENT> <画板名>...
  ticket pipeline set <PARENT> <ID> key=value...
  ticket pipeline ready <PARENT> <ID>`;

const FLAGS = {
  check: { bool: [], value: [] },
  show: { bool: [], value: [] },
  evidence: { bool: ["--blocked"], value: [] },
  start: { bool: ["--here", "--dry-run"], value: ["--board"] },
  close: { bool: ["--in-review", "--dry-run"], value: ["--blocked"] },
  audit: { bool: [], value: [] },
  land: { bool: [], value: ["--branch"] },
  cleanup: { bool: [], value: ["--branch"] },
};
const ARITY = { check: 0, show: 1, evidence: 1, start: 1, close: 1, audit: 1, land: 1, cleanup: 1 };

/** argv → { command, id, flags, values } 或 { error }。pipeline 子命令原样交给 runPipeline。 */
export function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (command === "pipeline") return { command, rest };
  const spec = FLAGS[command];
  if (!spec) return { error: USAGE };
  const flags = new Set();
  const values = new Map();
  const positional = [];
  const boards = [];
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index];
    if (spec.value.includes(arg)) {
      const value = rest[++index];
      if (value === undefined || value.startsWith("--")) return { error: `${arg} 缺值\n${USAGE}` };
      if (arg === "--board") {
        if (!isBoardName(value)) return { error: `非法画板名：${value}\n${USAGE}` };
        boards.push(value);
      } else values.set(arg, value);
    } else if (spec.bool.includes(arg)) flags.add(arg);
    else if (arg.startsWith("--")) return { error: `${command} 不认 ${arg}\n${USAGE}` };
    else positional.push(arg);
  }
  if (positional.length !== ARITY[command] || !positional.every(isTicketId))
    return { error: USAGE };
  if (flags.has("--in-review") && values.has("--blocked")) {
    return { error: `--in-review 与 --blocked 二选一\n${USAGE}` };
  }
  return { command, id: positional[0], flags, values, boards };
}

function runPipeline([sub, parent, ...rest], { cwd, tracker, out }) {
  if (!sub || !isTicketId(parent)) throw new UsageError();
  if (sub === "preflight") {
    if (!rest.length || rest.some((board) => !isBoardName(board))) throw new UsageError();
    out(`父票 ${parent}\n${designPreflight(cwd, rest)}`);
    return 0;
  }
  if (sub === "plan") {
    const resolved = [];
    for (let index = 0; index < rest.length; index += 2) {
      if (rest[index] !== "--resolved" || !isTicketId(rest[index + 1])) throw new UsageError();
      resolved.push(rest[index + 1]);
    }
    out(renderTable(refreshState(cwd, tracker, parent, resolved), stateFile(cwd, parent)));
    for (const line of parentWarnings(tracker.get(parent))) out(`${line}\n`);
    return 0;
  }
  if (sub === "show") {
    out(renderTable(loadState(cwd, parent), stateFile(cwd, parent)));
    return 0;
  }
  if (sub === "changes" && rest.length === 0) {
    const state = loadState(cwd, parent);
    const log = git(cwd, ["log", "--no-merges", "--format=%h %s", `${state.base}..HEAD`]);
    const outside = crossTicketCommits(log, state);
    out(
      outside.length
        ? `${outside.join("\n")}\n请在统一 review 中逐项说明引入原因。\n`
        : "没有标题引用其他票的提交；无票号提交仍需人工检查。\n",
    );
    return 0;
  }
  if (sub === "next") {
    const { picks, waiting, finished } = pickNext(refreshState(cwd, tracker, parent));
    if (finished) {
      out("全部完成\n");
      return 0;
    }
    for (const ticket of picks)
      out(`next ${ticket.id} line=${ticket.line} model=${ticket.model}\n`);
    for (const reason of waiting) out(`wait ${reason}\n`);
    return picks.length > 0 ? 0 : 1;
  }
  if (sub === "set") {
    const [id, ...pairs] = rest;
    if (!isTicketId(id) || pairs.length === 0) throw new UsageError();
    const state = loadState(cwd, parent);
    try {
      applySet(state, id, pairs);
    } catch (error) {
      throw new StateError(error.message);
    }
    saveState(cwd, parent, state);
    out(`${id}: ${pairs.join(" ")}\n`);
    return 0;
  }
  if (sub === "ready") {
    const [id] = rest;
    if (!isTicketId(id)) throw new UsageError();
    const state = loadState(cwd, parent);
    if (!state.tickets.some((ticket) => ticket.id === id)) {
      throw new StateError(`状态文件里没有 ${id}`);
    }
    return isReleased(state, id) ? 0 : 1;
  }
  throw new UsageError();
}

class UsageError extends Error {}

/** @returns {number} 退出码 */
export function main(argv, { cwd = process.cwd(), tracker, out, err } = {}) {
  const write = out ?? ((text) => process.stdout.write(text));
  const warn = err ?? ((text) => process.stderr.write(text));
  const args = parseArgs(argv);
  if (args.error) {
    warn(`${args.error}\n`);
    return 2;
  }
  const dryRun = args.flags?.has("--dry-run") ?? false;
  const trackerOf = () => tracker ?? createTracker({ dryRun });
  try {
    switch (args.command) {
      case "check":
        return runCheck(cwd);
      case "show":
        write(`${JSON.stringify(trackerOf().get(args.id), null, 2)}\n`);
        return 0;
      case "evidence":
        write(
          `${validateEvidence(args.id, { cwd, tracker: trackerOf(), blocked: args.flags.has("--blocked") })}\n`,
        );
        return 0;
      case "start":
        write(
          `${start(args.id, {
            cwd,
            tracker: trackerOf(),
            here: args.flags.has("--here"),
            boards: args.boards,
            log: (line) => warn(`${line}\n`),
          })}\n`,
        );
        warn(
          "下一步：实现、pnpm check 与定向验收、提交并填 .scratch/ticket/<ID>/evidence.md；中间放行用 close --in-review，全部完成后统一 pnpm check:full 再 close\n",
        );
        return 0;
      case "close": {
        const report = close(args.id, {
          cwd,
          tracker: trackerOf(),
          inReview: args.flags.has("--in-review"),
          blocked: args.values.get("--blocked") ?? null,
        });
        write(report.text);
        return report.exitCode;
      }
      case "audit": {
        const report = audit(args.id, { cwd, tracker: trackerOf() });
        write(report.text);
        return report.exitCode;
      }
      case "land":
        write(`${land(args.id, { cwd, branch: args.values.get("--branch") })}\n`);
        warn("下一步：ticket cleanup <ID>\n");
        return 0;
      case "cleanup":
        write(`${cleanup(args.id, { cwd, branch: args.values.get("--branch") })}\n`);
        return 0;
      case "pipeline":
        return runPipeline(args.rest, { cwd, tracker: trackerOf(), out: write });
    }
  } catch (error) {
    if (error instanceof UsageError) {
      warn(`${USAGE}\n`);
      return 2;
    }
    if (error instanceof Blocked) {
      warn(`✗ ${error.message}\n`);
      return 1;
    }
    if (error instanceof StateError) {
      warn(`${error.message}\n`);
      return 2;
    }
    throw error;
  }
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = main(process.argv.slice(2));
}
