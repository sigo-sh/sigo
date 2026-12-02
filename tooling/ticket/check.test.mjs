// 质量门排队锁：在临时 git 仓库上验证，不碰本仓库的锁文件。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

import { afterEach, beforeEach, test } from "vitest";

import { checkLock, readRecord, runCheck } from "./check.mjs";
import { workingTree } from "./git.mjs";
import { summarizePlaywright } from "./playwright-summary.mjs";

let repo;
let lockFile;

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "sigo-check-lock-"));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  lockFile = join(repo, ".git", "sigo-check", "run.lock");
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

const silent = () => {};

test("拿到锁时写入本进程 pid，释放后删掉锁文件", () => {
  const release = checkLock(repo, { log: silent });
  assert.equal(readFileSync(lockFile, "utf8").trim(), String(process.pid));
  release();
  assert.equal(existsSync(lockFile), false);
});

test("持有者还活着就排队，等它释放后再拿", () => {
  const release = checkLock(repo, { log: silent });
  writeFileSync(lockFile, "424242\n");
  const waits = [];
  let holderAlive = true;
  const logged = [];
  const second = checkLock(repo, {
    alive: () => holderAlive,
    wait: (ms) => {
      waits.push(ms);
      if (waits.length === 2) holderAlive = false;
    },
    log: (holder) => logged.push(holder),
  });
  assert.equal(waits.length, 2);
  assert.deepEqual(logged, [424242]);
  assert.equal(readFileSync(lockFile, "utf8").trim(), String(process.pid));
  second();
  release();
});

test("持有者已退出的锁视为过期，直接接手", () => {
  checkLock(repo, { log: silent });
  writeFileSync(lockFile, "424242\n");
  const release = checkLock(repo, {
    alive: () => false,
    wait: () => assert.fail("过期锁不该等待"),
    log: silent,
  });
  assert.equal(readFileSync(lockFile, "utf8").trim(), String(process.pid));
  release();
});

test("释放时锁已被别人接手就不删", () => {
  const release = checkLock(repo, { log: silent });
  writeFileSync(lockFile, "424242\n");
  release();
  assert.equal(readFileSync(lockFile, "utf8").trim(), "424242");
});

test("完整质量门保留实际 worker、项目重试上限和重试后通过的用例路径", () => {
  const playwright = summarizePlaywright({
    config: {
      workers: 8,
      metadata: { actualWorkers: 1 },
      projects: [{ retries: 0 }, { retries: 2 }],
    },
    suites: [
      {
        title: "resize.spec.ts",
        suites: [
          {
            title: "网格",
            specs: [
              { title: "保留旧屏", tests: [{ projectName: "desktop", status: "flaky" }] },
              { title: "接管", tests: [{ projectName: "web", status: "expected" }] },
            ],
          },
        ],
      },
    ],
    stats: { flaky: 1 },
  });
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Sigo",
      "-c",
      "user.email=sigo@example.test",
      "-c",
      "commit.gpgSign=false",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "初始化测试仓库",
    ],
    { cwd: repo },
  );
  assert.equal(runCheck(repo, { run: () => ({ status: 0, playwright }) }), 0);
  assert.deepEqual(readRecord(repo, workingTree(repo)).playwright, {
    workers: 1,
    retries: 2,
    flaky: ["desktop › resize.spec.ts › 网格 › 保留旧屏"],
  });
});

test("汇总发现重试统计缺项时报告错误", () => {
  assert.throws(
    () =>
      summarizePlaywright({
        config: { workers: 1, projects: [{ retries: 1 }] },
        suites: [],
        stats: { flaky: 1 },
      }),
    /重试通过的用例数量与汇总不一致/,
  );
});
