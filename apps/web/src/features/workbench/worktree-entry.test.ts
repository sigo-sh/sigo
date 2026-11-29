import { describe, expect, test } from "vitest";

import type { ComputerSpace } from "./computer-spaces.ts";
import {
  spaceAtCheckout,
  worktreeBase,
  worktreeChoices,
  type WorktreeChoice,
} from "./worktree-entry.ts";

// 工作树入口（SIGO-199）：按仓库投影列出检出，并认出落在某个检出上的 Space。

const repository = {
  commonDir: "/r/sigo/.git",
  path: "/r/sigo-feat",
  branch: "feat/x",
  behind: undefined,
  linked: true,
  worktrees: [
    { path: "/r/sigo", branch: "main", head: "1111111" },
    { path: "/r/sigo-feat", branch: "feat/x", head: "2222222" },
    { path: "/r/sigo.worktrees/sigo-3", branch: null, head: "abcdef0" },
  ],
};

function space(spaceId: string, path: string, coreId = "core-a", name = spaceId): ComputerSpace {
  return {
    coreId,
    spaceId,
    name,
    core: undefined,
    nested: false,
    repository: { ...repository, path },
  };
}

describe("spaceAtCheckout", () => {
  const spaces = [
    space("sp-main", "/r/sigo/", "core-a", "sigo"),
    space("sp-feat", "/r/sigo-feat", "core-a", "工作树"),
    space("sp-other-core", "/r/sigo", "core-b"),
  ];

  test("按目标 core 和检出路径认 Space，忽略结尾斜杠", () => {
    expect(spaceAtCheckout(spaces, "core-a", "/r/sigo")?.spaceId).toBe("sp-main");
    expect(spaceAtCheckout(spaces, "core-a", "/r/sigo-feat")?.spaceId).toBe("sp-feat");
    expect(spaceAtCheckout(spaces, "core-a", "/r/missing")).toBeUndefined();
  });

  test("另一台 core 上的同一路径不算同一个检出", () => {
    expect(spaceAtCheckout(spaces, "core-a", "/r/sigo")?.spaceId).not.toBe("sp-other-core");
  });
});

describe("worktreeChoices", () => {
  test("主检出在前，标出分支和已有 Space；没有 Space 的检出也列出", () => {
    const choices = worktreeChoices(
      repository,
      [space("sp-main", "/r/sigo"), space("sp-feat", "/r/sigo-feat")],
      "core-a",
    );
    expect(
      choices.map(({ path, name, branch, main, space: space_ }) => [
        path,
        name,
        branch,
        main,
        space_?.spaceId,
      ]),
    ).toEqual([
      ["/r/sigo", "sigo", "main", true, "sp-main"],
      ["/r/sigo-feat", "sigo-feat", "feat/x", false, "sp-feat"],
      ["/r/sigo.worktrees/sigo-3", "sigo-3", "abcdef0", false, undefined],
    ]);
    expect(worktreeChoices(undefined, [], "core-a")).toEqual([]);
  });
});

describe("worktreeBase", () => {
  const choices: WorktreeChoice[] = [
    {
      path: "/r/sigo",
      name: "sigo",
      branch: "main",
      main: true,
      space: undefined,
    },
    {
      path: "/r/sigo-feat",
      name: "sigo-feat",
      branch: "feat/x",
      main: false,
      space: undefined,
    },
  ];

  test("从当前 Space 实际所在的检出建新工作树；不在列表里时退回主检出", () => {
    expect(worktreeBase(repository, choices)?.path).toBe("/r/sigo-feat");
    expect(worktreeBase({ ...repository, path: "/r/sigo.worktrees/gone" }, choices)?.path).toBe(
      "/r/sigo",
    );
    expect(worktreeBase(undefined, choices)).toBeUndefined();
  });
});
