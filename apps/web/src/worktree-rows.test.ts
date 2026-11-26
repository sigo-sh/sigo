import type { RepositoryProjection, RepositoryWorktree } from "@sigo/environment/contract";
import type { AgentState, InboxEntry } from "@sigo/terminals/contract";
import { NO_INBOX_MARK } from "@sigo/terminals/contract";
import { describe, expect, test } from "vitest";

import { cwdInWorktree, spaceWorktrees, worktreeName, worktreeNameAt } from "./worktree-rows.ts";

// F5b（SIGO-109）：worktree 子行的数据。期望值手写在测试里，不从实现重算。

const core = { environmentId: "env-1", coreId: "core-1" };

const main: RepositoryWorktree = { path: "/repo/sigo", branch: "main", head: "1111111" };
const feature: RepositoryWorktree = { path: "/repo/sigo-feat", branch: "feat/x", head: "2222222" };
const detached: RepositoryWorktree = { path: "/repo/sigo-detached", branch: null, head: "3333333" };

function projection(worktrees: RepositoryWorktree[]): RepositoryProjection {
  return { branch: "main", head: null, behind: null, worktrees };
}

function entry(
  cwd: string | null,
  state: AgentState | null,
  overrides: Partial<InboxEntry> = {},
): InboxEntry {
  return {
    reference: { ...core, address: cwd ?? "t0" },
    createdAt: null,
    group: state === "blocked" || state === "error" ? "attention" : "active",
    state,
    title: cwd ?? "t0",
    agent: "claude",
    kind: null,
    message: null,
    progress: null,
    since: null,
    turn: 0,
    parent: null,
    cwd,
    request: null,
    mark: NO_INBOX_MARK,
    ...overrides,
  };
}

describe("cwdInWorktree", () => {
  test("按路径段判断：目录本身和子目录算，前缀相同的兄弟目录不算", () => {
    expect(cwdInWorktree("/repo/sigo", "/repo/sigo")).toBe(true);
    expect(cwdInWorktree("/repo/sigo/src", "/repo/sigo")).toBe(true);
    expect(cwdInWorktree("/repo/sigo/", "/repo/sigo")).toBe(true);
    expect(cwdInWorktree("/repo/sigo-other", "/repo/sigo")).toBe(false);
    expect(cwdInWorktree("/repo", "/repo/sigo")).toBe(false);
  });

  test("worktreeName 取目录名，忽略末尾斜杠", () => {
    expect(worktreeName("/repo/sigo-feat")).toBe("sigo-feat");
    expect(worktreeName("/repo/sigo-feat/")).toBe("sigo-feat");
  });
});

describe("spaceWorktrees", () => {
  test("列出主工作树以外的子行；分离 HEAD 用短提交号代替分支名", () => {
    expect(spaceWorktrees([main, feature, detached], [], core)).toEqual([
      { path: feature.path, name: "sigo-feat", branch: "feat/x" },
      { path: detached.path, name: "sigo-detached", branch: "3333333" },
    ]);
  });

  test("状态点取工作树里最高的 agent 状态：等你处理 > 出错 > 进行中，完成和空闲不点亮", () => {
    const rows = spaceWorktrees(
      [main, feature],
      [
        entry("/repo/sigo-feat/src", "working"),
        entry("/repo/sigo-feat", "error"),
        entry("/repo/sigo-feat/src/app", "blocked"),
        entry("/repo/sigo-feat/src/app", "done"),
        entry("/repo/sigo-feat/src/app", "idle"),
        entry("/repo/sigo", "blocked"),
      ],
      core,
    );
    expect(rows).toEqual([
      { path: feature.path, name: "sigo-feat", branch: "feat/x", status: "attention" },
    ]);
  });

  test("只认同一环境、同一 core 的条目；别处的终端和没有 cwd 的条目不算", () => {
    expect(
      spaceWorktrees(
        [main, feature],
        [
          entry("/repo/sigo-feat", "blocked", {
            reference: { environmentId: "env-2", coreId: "core-1", address: "t1" },
          }),
          entry("/repo/sigo-feat", "blocked", {
            reference: { environmentId: "env-1", coreId: "core-2", address: "t2" },
          }),
          entry(null, "blocked"),
          entry("/repo/sigo-other", "blocked"),
        ],
        core,
      ),
    ).toEqual([{ path: feature.path, name: "sigo-feat", branch: "feat/x" }]);
  });

  test("只有主工作树时没有子行", () => {
    expect(spaceWorktrees([main], [], core)).toEqual([]);
    expect(spaceWorktrees([], [], core)).toEqual([]);
  });
});

describe("worktreeNameAt", () => {
  test("终端 cwd 在哪个工作树里就取哪个名字；不在或没有投影时为空", () => {
    const repo = projection([main, feature]);
    expect(worktreeNameAt(repo, "/repo/sigo/src")).toBe("sigo");
    expect(worktreeNameAt(repo, "/repo/sigo-feat/src/app")).toBe("sigo-feat");
    expect(worktreeNameAt(repo, "/elsewhere")).toBeUndefined();
    expect(worktreeNameAt(repo, null)).toBeUndefined();
    expect(worktreeNameAt(undefined, "/repo/sigo")).toBeUndefined();
  });
});
