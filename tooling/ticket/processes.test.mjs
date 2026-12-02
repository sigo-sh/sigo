import assert from "node:assert/strict";

import { test } from "vitest";

import { leftoversOf, processTable } from "./processes.mjs";

const dir = "/repo/.worktrees/feat-sigo-70";

const rows = [
  { pid: 10, ppid: 1, cwd: dir, tty: "ttys001", executable: "codex" },
  { pid: 11, ppid: 10, cwd: dir, tty: "??", executable: "zsh" },
  { pid: 12, ppid: 11, cwd: dir, tty: "??", executable: "node" },
  { pid: 20, ppid: 10, cwd: dir, tty: "??", executable: "zsh" },
  { pid: 22, ppid: 1, cwd: `${dir}/apps/mobile`, tty: "??", executable: "node" },
  { pid: 30, ppid: 1, cwd: "/repo", tty: "??", executable: "hc" },
  { pid: 40, ppid: 1, cwd: "/repo/.worktrees/feat-sigo-700", tty: "??", executable: "node" },
];

test("残留进程：只检查当前 worktree，排除会话 CLI 和当前命令的祖先", () => {
  assert.deepEqual(
    leftoversOf(rows, { dir, self: 12 }).map(({ pid }) => pid),
    [20, 22],
  );
});

test("残留进程：当前命令同组管道和会话附带进程排除，会话 CLI 本身的进程组照查", () => {
  const piped = [
    { pid: 10, ppid: 1, pgid: 10, cwd: dir, tty: "ttys001", executable: "claude" },
    { pid: 50, ppid: 10, pgid: 50, cwd: dir, tty: "??", executable: "zsh" },
    { pid: 51, ppid: 50, pgid: 50, cwd: dir, tty: "??", executable: "node" },
    { pid: 52, ppid: 50, pgid: 50, cwd: dir, tty: "??", executable: "head" },
    { pid: 60, ppid: 10, pgid: 60, cwd: dir, tty: "??", executable: "caffeinate" },
    { pid: 63, ppid: 1, pgid: 63, cwd: dir, tty: "??", executable: "afplay" },
    { pid: 61, ppid: 10, pgid: 10, cwd: dir, tty: "??", executable: "node" },
    { pid: 62, ppid: 1, pgid: 62, cwd: dir, tty: "??", executable: "tail" },
  ];
  assert.deepEqual(
    leftoversOf(piped, { dir, self: 51 }).map(({ pid }) => pid),
    [61, 62],
  );
});

test("残留进程：有 TTY 的独立空闲 shell 可停靠，执行器子进程和无 TTY 的 shell 照查", () => {
  const shells = [
    ...rows,
    { pid: 70, ppid: 1, cwd: dir, tty: "ttys002", executable: "zsh" },
    { pid: 71, ppid: 10, cwd: dir, tty: "ttys001", executable: "zsh" },
    { pid: 72, ppid: 1, cwd: dir, tty: "pts/2", executable: "bash" },
    { pid: 73, ppid: 72, cwd: dir, tty: "pts/2", executable: "node" },
    { pid: 74, ppid: 1, cwd: dir, tty: "?", executable: "sh" },
  ];
  assert.deepEqual(
    leftoversOf(shells, { dir, self: 12 }).map(({ pid }) => pid),
    [20, 22, 71, 72, 73, 74],
  );
});

test("进程采集只查询 cwd 与 comm，不读取可能含凭据的参数", () => {
  const collected = processTable((cmd, args) => {
    if (cmd === "lsof") {
      assert.deepEqual(args, ["-a", "-d", "cwd", "-F", "pn"]);
      return `p70\nn${dir}\n`;
    }
    assert.equal(cmd, "ps");
    assert.deepEqual(args, ["-axo", "pid=,ppid=,pgid=,tty=,comm="]);
    return "   70 1 70 ?? /Applications/Example App.app/Contents/MacOS/Example App\n";
  });
  assert.deepEqual(collected, [
    { pid: 70, ppid: 1, pgid: 70, cwd: dir, tty: "??", executable: "Example App" },
  ]);
});
