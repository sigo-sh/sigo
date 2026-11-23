#!/usr/bin/env node
// 本检出起的本地开发栈（wrangler dev / vite / scripts/dev.mjs / 各 fake-*.mjs 替身）的清点与停止。
// 只认工作目录在本检出内的进程：别的 worktree 起的栈不受影响。
//
//   node scripts/dev-stack.mjs list    列出本检出的本地栈进程
//   node scripts/dev-stack.mjs stop    SIGTERM，5 秒后仍在的 SIGKILL
//
// 收尾时停掉自己起的栈，下一个会话才不会撞端口（8787 / 8788 / 7001 等）。
import { execFileSync } from "node:child_process";
import path from "node:path";

const STACK = /wrangler(?:-dist\/cli\.js)? dev|\bvite\b|scripts\/dev\.mjs|fake-[\w-]+\.mjs/;

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();

/** 进程的工作目录；读不到（已退出 / 无权限）返回 null。 */
function cwdOf(pid) {
  try {
    const out = execFileSync("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const line = out.split("\n").find((entry) => entry.startsWith("n"));
    return line ? line.slice(1) : null;
  } catch {
    return null;
  }
}

function stackProcesses() {
  const out = execFileSync("ps", ["-eo", "pid=,command="], { encoding: "utf8" });
  return (
    out
      .split("\n")
      .map((line) => line.trim().match(/^(\d+)\s+(.*)$/))
      .filter((match) => match !== null && STACK.test(match[2]) && Number(match[1]) !== process.pid)
      .map((match) => ({ pid: Number(match[1]), command: match[2], cwd: cwdOf(Number(match[1])) }))
      .filter(({ cwd }) => cwd !== null && (cwd === root || cwd.startsWith(`${root}${path.sep}`)))
      // 嵌套在本检出目录下的其他 worktree（如 .claude/worktrees/*）不算本检出
      .filter(({ cwd }) => toplevelOf(cwd) === root)
  );
}

function toplevelOf(dir) {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const command = process.argv[2];
const found = stackProcesses();

if (command === "list") {
  if (found.length === 0) process.stdout.write("本检出没有在跑的本地栈进程\n");
  for (const { pid, command: cmd } of found) process.stdout.write(`${pid}\t${cmd.slice(0, 120)}\n`);
} else if (command === "stop") {
  for (const { pid } of found) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // 已退出
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 5000));
  const stubborn = found.filter(({ pid }) => alive(pid));
  for (const { pid } of stubborn) process.kill(pid, "SIGKILL");
  process.stdout.write(
    `已停 ${found.length} 个进程${stubborn.length > 0 ? `（其中 ${stubborn.length} 个用了 SIGKILL）` : ""}\n`,
  );
} else {
  process.stderr.write("用法：node scripts/dev-stack.mjs list|stop\n");
  process.exit(2);
}
