// 实现 worktree 的判定：续跑复用 / 新建 / --here
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { branchCarries, parseWorktreeList, resolveWorktree } from "./worktree.mjs";

const MAIN = { path: "/repo", branch: "develop", hasState: false };
const base = { parent: "SIG-20", here: false, current: "/repo" };

describe("resolveWorktree", () => {
  it("没有现成 worktree：默认新建 feat/<父票号小写>", () => {
    assert.deepEqual(resolveWorktree({ ...base, worktrees: [MAIN] }), {
      action: "create",
      branch: "feat/sig-20",
      reason: "没有现成 worktree，新建",
    });
  });

  it("--branch 指定分支名", () => {
    const decision = resolveWorktree({
      ...base,
      branch: "refactor/sig-20-receipts",
      worktrees: [MAIN],
    });
    assert.equal(decision.branch, "refactor/sig-20-receipts");
  });

  it("--here：无论有没有现成 worktree 都用当前检出", () => {
    const other = { path: "/repo/.worktrees/feat-sig-20", branch: "feat/sig-20", hasState: true };
    assert.deepEqual(
      resolveWorktree({ ...base, here: true, current: "/x", worktrees: [MAIN, other] }),
      {
        action: "use",
        path: "/x",
        reason: "--here：用当前检出",
      },
    );
  });

  it("状态文件优先于分支名：续跑落回排过票的那个 worktree", () => {
    const named = { path: "/w/a", branch: "feat/sig-20", hasState: false };
    const planned = { path: "/w/b", branch: "refactor/receipts", hasState: true };
    assert.equal(resolveWorktree({ ...base, worktrees: [MAIN, named, planned] }).path, "/w/b");
  });

  it("分支名含票号完整片段：复用", () => {
    const named = { path: "/w/a", branch: "refactor/sig-20-receipts", hasState: false };
    assert.equal(resolveWorktree({ ...base, worktrees: [MAIN, named] }).path, "/w/a");
  });

  it("票号前缀不误中：sig-2 不匹配 sig-20 的分支", () => {
    const named = { path: "/w/a", branch: "feat/sig-20", hasState: false };
    assert.equal(
      resolveWorktree({ ...base, parent: "SIG-2", worktrees: [MAIN, named] }).action,
      "create",
    );
  });
});

describe("parseWorktreeList", () => {
  it("解析 porcelain：主仓在首位，detached 的 branch 为 null", () => {
    const porcelain = [
      "worktree /repo\nHEAD aaa\nbranch refs/heads/develop",
      "worktree /repo/.worktrees/feat-sig-20\nHEAD bbb\nbranch refs/heads/feat/sig-20",
      "worktree /repo/.worktrees/tmp\nHEAD ccc\ndetached",
    ].join("\n\n");
    assert.deepEqual(parseWorktreeList(`${porcelain}\n`), [
      { path: "/repo", branch: "develop" },
      { path: "/repo/.worktrees/feat-sig-20", branch: "feat/sig-20" },
      { path: "/repo/.worktrees/tmp", branch: null },
    ]);
  });
});

describe("branchCarries", () => {
  it("票号是完整片段才算", () => {
    assert.equal(branchCarries("refactor/sig-23-social", "SIG-23"), true);
    assert.equal(branchCarries("feat/sig-23", "SIG-23"), true);
    assert.equal(branchCarries("feat/sig-230", "SIG-23"), false);
    assert.equal(branchCarries("test/pipeline-smoke", "SIG-23"), false);
  });
});
