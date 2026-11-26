import assert from "node:assert/strict";

import { test } from "vitest";

import { leftoversOf } from "./processes.mjs";

const dir = "/repo/.worktrees/feat-sigo-70";

const rows = [
  { pid: 10, ppid: 1, cwd: dir, command: "claude --model opus /implement-ticket SIGO-71" },
  { pid: 11, ppid: 10, cwd: dir, command: "/bin/zsh -c node tooling/ticket/cli.mjs close SIGO-71" },
  { pid: 12, ppid: 11, cwd: dir, command: "node tooling/ticket/cli.mjs close SIGO-71" },
  {
    pid: 20,
    ppid: 10,
    cwd: dir,
    command: "/bin/zsh -c xcrun simctl get_app_container booted sh.sigo.app | head -1",
  },
  { pid: 21, ppid: 1, cwd: "/tmp", command: `node ${dir}/apps/companion/dist/main.js start` },
  { pid: 22, ppid: 1, cwd: `${dir}/apps/mobile`, command: "node expo start --port 8093" },
  {
    pid: 30,
    ppid: 1,
    cwd: dir,
    command: "bash -c while true; do r=$(hc wait sigo-72 --json); done",
  },
  { pid: 40, ppid: 1, cwd: "/repo/.worktrees/feat-sigo-700", command: "node expo start" },
  {
    pid: 41,
    ppid: 1,
    cwd: "/elsewhere",
    command: "node /repo/.worktrees/feat-sigo-700/apps/companion/dist/main.js",
  },
];

test("残留进程：工作目录或命令行落在本 worktree 里的后台进程都算", () => {
  const found = leftoversOf(rows, { dir, self: 12 }).map((row) => row.pid);
  assert.deepEqual(found, [20, 21, 22]);
});

test("残留进程：会话 CLI、当前命令的祖先、编排者的 hc wait 循环、相邻 worktree 都不算", () => {
  const found = new Set(leftoversOf(rows, { dir, self: 12 }).map((row) => row.pid));
  for (const pid of [10, 11, 12, 30, 40, 41]) assert.equal(found.has(pid), false, `pid ${pid}`);
});
