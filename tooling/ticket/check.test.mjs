// 质量门排队锁：在临时 git 仓库上验证，不碰本仓库的锁文件。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

import { afterEach, beforeEach, test } from "vitest";

import { checkLock } from "./check.mjs";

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
