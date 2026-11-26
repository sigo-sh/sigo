// 执行会话停下前的残留进程检查：工作目录或命令行落在本 worktree 里的进程。
// 残留的后台 shell、Metro、Companion、Electron 会让 hc 一直把会话记为 working，
// 编排者的 `hc wait` 因此收不到停下信号。
import { execFileSync } from "node:child_process";

/** 会话本身和编排者的等待循环，不算残留。 */
const AGENT_CLI = /^(?:\S*\/)?(?:claude|codex|opencode|pi)(?:\s|$)/;
const ORCHESTRATOR_WAIT = /\bhc wait\b/;

/**
 * 从进程表里挑出属于这个 worktree 的残留进程。
 * @param {{pid: number, ppid: number, cwd: string, command: string}[]} rows
 * @param {{dir: string, self: number}} options dir 是 worktree 根目录；self 是当前进程，它和它的祖先都排除
 */
export function leftoversOf(rows, { dir, self }) {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const ancestors = new Set();
  for (let pid = self; pid > 1 && !ancestors.has(pid); pid = byPid.get(pid)?.ppid ?? 0) {
    ancestors.add(pid);
  }
  const inside = (path) => path === dir || path.startsWith(`${dir}/`);
  const mentions = (command) => command.includes(`${dir}/`) || command.endsWith(dir);
  return rows.filter(
    (row) =>
      !ancestors.has(row.pid) &&
      !AGENT_CLI.test(row.command) &&
      !ORCHESTRATOR_WAIT.test(row.command) &&
      (inside(row.cwd) || mentions(row.command)),
  );
}

function run(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch (error) {
    // lsof 对无权限的进程退出 1，但 stdout 仍有可读部分。
    return typeof error.stdout === "string" ? error.stdout : "";
  }
}

/** 本机进程表（pid、ppid、命令行、工作目录）；macOS 与 Linux 都有 ps 和 lsof。 */
export function processTable() {
  const cwds = new Map();
  let pid = 0;
  for (const line of run("lsof", ["-a", "-d", "cwd", "-F", "pn"]).split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n") && pid) cwds.set(pid, line.slice(1));
  }
  return run("ps", ["-axo", "pid=,ppid=,command="])
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map(([, pid, ppid, command]) => ({
      pid: Number(pid),
      ppid: Number(ppid),
      cwd: cwds.get(Number(pid)) ?? "",
      command,
    }));
}
