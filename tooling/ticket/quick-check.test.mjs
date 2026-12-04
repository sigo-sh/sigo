import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

import { test } from "vitest";

import { checkProof, quickCheckProof, readQuickRecord } from "./check.mjs";
import { workingTree } from "./git.mjs";
import { runQuickCheck } from "./quick-check.mjs";

test("快档独立运行时申请并释放共享锁，失败也释放", () => {
  const calls = [];
  const result = runQuickCheck("/test", {
    held: false,
    lock: () => {
      calls.push("锁");
      return () => calls.push("释放");
    },
    run: () => {
      calls.push("检查");
      return 1;
    },
  });
  assert.equal(result, 1);
  assert.deepEqual(calls, ["锁", "检查", "释放"]);
});

test("完整质量门已持锁时快档不重复申请", () => {
  assert.equal(
    runQuickCheck("/test", {
      held: true,
      lock: () => {
        throw new Error("不应重复持锁");
      },
      run: () => 0,
    }),
    0,
  );
});

test("两个进程的快档不会同时运行", async () => {
  const root = mkdtempSync(join(tmpdir(), "sigo-quick-check-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    const log = join(root, "calls.log");
    const script = `import { appendFileSync } from "node:fs";
import { runQuickCheck } from ${JSON.stringify(new URL("./quick-check.mjs", import.meta.url).href)};
const [cwd, log, id] = process.argv.slice(1);
process.exitCode = runQuickCheck(cwd, { held: false, run() {
  appendFileSync(log, id + ":开始\\n");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  appendFileSync(log, id + ":结束\\n");
  return 0;
} });`;
    const run = (id) =>
      new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ["--input-type=module", "-e", script, root, log, id]);
        child.on("error", reject);
        child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`退出 ${code}`))));
      });
    await Promise.all([run("甲"), run("乙")]);
    const lines = readFileSync(log, "utf8").trim().split("\n");
    assert.equal(lines[0].replace(":开始", ""), lines[1].replace(":结束", ""));
    assert.equal(lines[2].replace(":开始", ""), lines[3].replace(":结束", ""));
    assert.notEqual(lines[0], lines[2]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function initGitRepo() {
  const root = mkdtempSync(join(tmpdir(), "sigo-quick-proof-"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
  execFileSync("git", ["config", "user.name", "test"], { cwd: root });
  execFileSync("git", ["config", "commit.gpgsign", "false"], { cwd: root });
  writeFileSync(join(root, "README.md"), "hello\n");
  execFileSync("git", ["add", "-A"], { cwd: root });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: root });
  return root;
}

test("快档通过后按 tree hash 写独立记录，不冒充全量 check:full 凭据", () => {
  const root = initGitRepo();
  try {
    const tree = workingTree(root);
    assert.equal(runQuickCheck(root, { held: false, run: () => 0 }), 0);
    const record = readQuickRecord(root, tree);
    assert.equal(record?.ok, true);
    assert.equal(record?.tree, tree);
    assert.equal(quickCheckProof(root).ok, true);
    assert.equal(checkProof(root).ok, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("快档失败记录为未通过，工作区漂移时不写记录", () => {
  const root = initGitRepo();
  try {
    const tree = workingTree(root);
    assert.equal(
      runQuickCheck(root, {
        held: false,
        run: (cwd) => {
          writeFileSync(join(cwd, "drifted.txt"), "x\n");
          return 0;
        },
      }),
      0,
    );
    assert.equal(readQuickRecord(root, tree), null);

    rmSync(join(root, "drifted.txt"));
    assert.equal(runQuickCheck(root, { held: false, run: () => 1 }), 1);
    assert.equal(readQuickRecord(root, tree)?.ok, false);
    assert.equal(quickCheckProof(root).ok, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
