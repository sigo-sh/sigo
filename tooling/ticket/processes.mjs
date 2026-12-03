// 执行会话停下前，按工作目录和进程关系检查本 worktree 的残留进程。
// 残留的后台 shell、Metro、Companion、Electron 会让 hc 一直把会话记为 working，
// 编排者的 `hc wait` 因此收不到停下信号。
import { execFileSync } from "node:child_process";
import { basename } from "node:path";

/** 会话 CLI 本身不算残留。 */
const AGENT_CLI = new Set(["claude", "codex", "opencode", "pi"]);
/** 会话附带的系统进程：防睡眠的 caffeinate、通知 hook 放的提示音 afplay，随会话或自行结束，不是残留。 */
const SESSION_EXTRAS = new Set(["caffeinate", "afplay"]);
const SHELLS = new Set(["zsh", "bash", "fish", "sh", "dash", "ksh"]);

/**
 * 从进程表里挑出属于这个 worktree 的残留进程。
 * @param {{pid: number, ppid: number, pgid?: number, cwd: string, tty: string, executable: string}[]} rows
 * @param {{dir: string, self: number}} options dir 是 worktree 根目录；self 是当前进程，它和它的祖先都排除
 *
 * 调用命令本身的进程组（例如 `cli.mjs close | head -1` 里的 head）也排除：从 self 往上走到会话 CLI
 * 为止，沿途祖先所在的进程组都算调用链。会话 CLI 自己的进程组不算，免得把它起的后台进程一并放过。
 */
export function leftoversOf(rows, { dir, self }) {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const ancestors = new Set();
  const groups = new Set();
  const parentsWithChildren = new Set(rows.map((row) => row.ppid));
  let belowAgent = true;
  let agent;
  for (let pid = self; pid > 1 && !ancestors.has(pid); pid = byPid.get(pid)?.ppid ?? 0) {
    ancestors.add(pid);
    const row = byPid.get(pid);
    if (row && AGENT_CLI.has(row.executable)) {
      agent ??= pid;
      belowAgent = false;
    }
    if (belowAgent && row?.pgid) groups.add(row.pgid);
  }
  const inside = (path) => path === dir || path.startsWith(`${dir}/`);
  function belongsToAgent(row) {
    const seen = new Set();
    for (let pid = row.ppid; pid > 1 && !seen.has(pid); pid = byPid.get(pid)?.ppid ?? 0) {
      if (pid === agent) return true;
      seen.add(pid);
    }
    return false;
  }
  return rows.filter(
    (row) =>
      !ancestors.has(row.pid) &&
      !AGENT_CLI.has(row.executable) &&
      !SESSION_EXTRAS.has(row.executable) &&
      !(row.pgid && groups.has(row.pgid)) &&
      inside(row.cwd) &&
      (!SHELLS.has(row.executable) ||
        /^\?+$/.test(row.tty) ||
        parentsWithChildren.has(row.pid) ||
        belongsToAgent(row)),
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

/** macOS 与 Linux 的 ps comm 字段只返回可执行文件名，不请求启动参数或环境变量。 */
export function processTable(read = run) {
  const cwds = new Map();
  let pid = 0;
  for (const line of read("lsof", ["-a", "-d", "cwd", "-F", "pn"]).split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n") && pid) cwds.set(pid, line.slice(1));
  }
  return read("ps", ["-axo", "pid=,ppid=,pgid=,tty=,comm="])
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/))
    .filter(Boolean)
    .map(([, pid, ppid, pgid, tty, executable]) => ({
      pid: Number(pid),
      ppid: Number(ppid),
      pgid: Number(pgid),
      cwd: cwds.get(Number(pid)) ?? "",
      tty,
      executable: basename(executable).replace(/^-/, ""),
    }));
}
