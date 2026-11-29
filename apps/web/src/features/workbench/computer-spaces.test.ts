import type { LayoutSnapshot } from "@sigo/layout/contract";
import { describe, expect, test } from "vitest";

import { computerSpaces, spaceRepository } from "./computer-spaces.ts";

function layout(...names: (string | null)[]): LayoutSnapshot {
  return {
    version: 1,
    value: {
      spaces: names.map((name, index) => ({ id: `sp-${index}`, name, tabs: [] })),
    },
  };
}

const cores = [
  { coreId: "a".repeat(32), name: "core-a", terminals: [] },
  { coreId: "b".repeat(32), name: "core-b", terminals: [] },
];

describe("computerSpaces", () => {
  test("两个 core 的 Space 合并成一组，名字不同时不附 core 名", () => {
    const rows = computerSpaces(cores, [layout("sigo"), layout("berth")]);
    expect(rows.map(({ name, core }) => [name, core])).toEqual([
      ["sigo", undefined],
      ["berth", undefined],
    ]);
  });

  test("不同 core 里同名 Space 才附 core 展示名，不露 coreId", () => {
    const rows = computerSpaces(cores, [layout("sigo", "docs"), layout("sigo")]);
    expect(rows.map(({ name, core }) => [name, core])).toEqual([
      ["sigo", "core-a"],
      ["docs", undefined],
      ["sigo", "core-b"],
    ]);
    expect(JSON.stringify(rows.map(({ name, core }) => [name, core]))).not.toContain("aaaa");
  });

  test("同一个 core 里的同名 Space 不附 core 名；没起名的按序号补", () => {
    const rows = computerSpaces(cores, [layout("x", "x", null), undefined]);
    expect(rows.map(({ name, core }) => [name, core])).toEqual([
      ["x", undefined],
      ["x", undefined],
      ["Space 3", undefined],
    ]);
  });

  test("没起名时按 folder 的目录/检出显示（SIGO-197），显式名称优先", () => {
    const rows = computerSpaces(cores, [
      {
        version: 1,
        value: {
          spaces: [
            { id: "sp-0", name: "", folder: "/repos/herdbeat", tabs: [] },
            { id: "sp-1", name: null, folder: "/repos/herdbeat/.worktrees/feat-x", tabs: [] },
            { id: "sp-2", name: "笔记", folder: "/repos/other", tabs: [] },
            { id: "sp-3", name: "  ", folder: "", tabs: [] },
          ],
        },
      },
    ]);
    expect(rows.map(({ name }) => name)).toEqual(["herdbeat", "feat-x", "笔记", "Space 4"]);
  });
});

describe("spaceRepository", () => {
  const worktree = (path: string, branch: string | null, head: string) => ({ path, branch, head });

  test("一个工作树只写分支，多个时附「N 个 worktree」，落后时给出 ↓N", () => {
    const develop = worktree("/b", "develop", "0a1b2c3");
    expect(
      spaceRepository({
        branch: "develop",
        head: null,
        behind: 3,
        worktrees: [develop],
      }),
    ).toEqual({ branch: "develop", label: "develop", behind: 3, worktrees: [develop] });
    const main = worktree("/e", "main", "1111111");
    const feature = worktree("/e-x", "feat/x", "2222222");
    expect(
      spaceRepository({
        branch: "main",
        head: null,
        behind: 0,
        worktrees: [main, feature],
      }),
    ).toEqual({
      branch: "main",
      label: "main · 2 个 worktree",
      behind: undefined,
      worktrees: [main, feature],
    });
  });

  test("分离 HEAD 用短提交号；没有上游不显示 ↓；没有仓库时为空", () => {
    const detached = worktree("/s", null, "1a2b3c4");
    expect(
      spaceRepository({
        branch: null,
        head: "1a2b3c4",
        behind: null,
        worktrees: [detached],
      }),
    ).toEqual({
      branch: "1a2b3c4",
      label: "1a2b3c4",
      behind: undefined,
      worktrees: [detached],
    });
    expect(spaceRepository(undefined)).toBeUndefined();
  });

  test("Space 行按 Space id 取布局回复里的仓库投影，没有的只显示名字", () => {
    const main = worktree("/s", "main", "3333333");
    const rows = computerSpaces(cores.slice(0, 1), [
      {
        ...layout("sigo", "misc"),
        repositories: {
          "sp-0": { branch: "main", head: null, behind: 4, worktrees: [main] },
        },
      },
    ]);
    expect(
      rows.map(({ name, repository }) => [name, repository?.label, repository?.behind]),
    ).toEqual([
      ["sigo", "main", 4],
      ["misc", undefined, undefined],
    ]);
  });
});
