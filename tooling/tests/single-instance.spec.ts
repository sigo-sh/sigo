import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { runCompanion, runCompanionToExit, runStatus } from "./companion-fixture.ts";

// 同一个状态目录只运行一个 Companion（ADR-0006）：两个命令行 Companion 用同一个状态目录，
// 后起的一个报错退出并说明谁在运行；`sigo status` 显示锁的持有者。不需要 core，也不连中继。

let root: string;
let env: NodeJS.ProcessEnv;

test.beforeEach(() => {
  root = mkdtempSync(join(process.env.TMPDIR ?? "/tmp", "sigo-single-"));
  env = {
    PATH: process.env.PATH,
    HOME: root,
    SIGO_STATE_DIR: join(root, "state"),
    HC_SOCKET: join(root, "missing-core.sock"),
  };
});

test.afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

test("已有命令行 Companion 时，第二个报错退出并说明持有者；status 显示持有者", async () => {
  expect(runStatus(env).output).toContain("Companion 没有在运行。");

  const first = runCompanion(env);
  try {
    await first.origin;
    await expect.poll(first.output).toContain("连不上 core（HC_SOCKET）。");
    const second = runCompanionToExit(env);
    expect(second.code).not.toBe(0);
    expect(second.output).toContain(`这台电脑上已有 Companion 在运行：命令行（进程 ${first.pid}，`);

    expect(runStatus(env).output).toContain(`Companion 正在运行：命令行（进程 ${first.pid}，`);
  } finally {
    await first.stop();
  }

  expect(runStatus(env).output).toContain("Companion 没有在运行。");
  // 第一个停下后锁已释放，可以再起一个。
  const again = runCompanion(env);
  try {
    await again.origin;
  } finally {
    await again.stop();
  }
});
