import type { LayoutSnapshot } from "@sigo/layout/contract";
import { describe, expect, test } from "vitest";

import {
  computerSpaces,
  groupSpaces,
  machineStatusText,
  spaceOrder,
  spaceRepository,
} from "./computer-spaces.ts";
import type { LayoutView } from "./layout-api.ts";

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

const worktree = (path: string, branch: string | null, head: string) => ({ path, branch, head });

/** 仓库投影：主检出 `/r/sigo`，可带一个关联工作树；`checkout` 是 Space 实际所在的检出。 */
function projection({
  commonDir = "/r/sigo/.git",
  checkout = { path: "/r/sigo", branch: "main", head: null, behind: 2, linked: false },
}: {
  commonDir?: string;
  checkout?: {
    path: string;
    branch: string | null;
    head: string | null;
    behind: number | null;
    linked: boolean;
  };
} = {}) {
  return {
    commonDir,
    branch: "main",
    head: null,
    behind: 2,
    worktrees: [
      worktree("/r/sigo", "main", "1111111"),
      worktree("/r/sigo-feat", "feat/x", "2222222"),
    ],
    checkout,
  };
}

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

  test("同一 core 经两条 socket 路径发现时只列一次，写回顺序也不重复（SIGO-198 review J3）", () => {
    const first = cores[0]!;
    const rows = computerSpaces(
      [first, { ...first, name: "alias" }],
      [layout("sigo", "docs"), layout("sigo", "docs")],
    );
    expect(rows.map(({ spaceId }) => spaceId)).toEqual(["sp-0", "sp-1"]);
    expect(spaceOrder(rows)).toEqual(new Map([[first.coreId, ["sp-0", "sp-1"]]]));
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
  test("用 Space 实际所在检出的分支和落后数，不用主工作树的", () => {
    expect(
      spaceRepository(
        projection({
          checkout: {
            path: "/r/sigo-feat",
            branch: "feat/x",
            head: null,
            behind: 0,
            linked: true,
          },
        }),
      ),
    ).toEqual({
      commonDir: "/r/sigo/.git",
      path: "/r/sigo-feat",
      branch: "feat/x",
      behind: undefined,
      linked: true,
      worktrees: [
        worktree("/r/sigo", "main", "1111111"),
        worktree("/r/sigo-feat", "feat/x", "2222222"),
      ],
    });
  });

  test("分离 HEAD 用短提交号；有落后数时给出 ↓N；没有仓库时为空", () => {
    expect(
      spaceRepository(
        projection({
          checkout: { path: "/r/sigo", branch: null, head: "3333333", behind: 4, linked: false },
        }),
      ),
    ).toMatchObject({ branch: "3333333", behind: 4, linked: false });
    expect(spaceRepository(undefined)).toBeUndefined();
  });

  test("Space 行按 Space id 取布局回复里的仓库投影，没有的只显示名字", () => {
    const rows = computerSpaces(cores.slice(0, 1), [
      {
        ...layout("sigo", "misc"),
        repositories: { "sp-0": projection() },
      } satisfies LayoutView,
    ]);
    expect(
      rows.map(({ name, repository }) => [
        name,
        repository?.branch,
        repository?.behind,
        repository?.linked,
      ]),
    ).toEqual([
      ["sigo", "main", 2, false],
      ["misc", undefined, undefined, undefined],
    ]);
  });
});

describe("groupSpaces", () => {
  const row = (id: string, repository?: ReturnType<typeof projection>, coreId = "core") => ({
    coreId,
    spaceId: id,
    name: id,
    core: undefined,
    nested: false,
    ...(repository && { repository: spaceRepository(repository) }),
  });

  const linked = (commonDir = "/r/sigo/.git", path = "/r/sigo-feat") =>
    projection({
      commonDir,
      checkout: { path, branch: "feat/x", head: null, behind: null, linked: true },
    });

  test("关联工作树 Space 移到仓库第一个主检出 Space 后并缩进；其它顶层 Space 保持相对顺序", () => {
    const rows = groupSpaces([
      row("sp-wt", linked()),
      row("sp-note"),
      row("sp-main", projection()),
    ]);
    expect(rows.map(({ spaceId, nested }) => [spaceId, nested])).toEqual([
      ["sp-note", false],
      ["sp-main", false],
      ["sp-wt", true],
    ]);
  });

  test("没有主检出 Space 时关联 Space 留在顶层；多个主检出 Space 时其余保持顶层", () => {
    expect(
      groupSpaces([row("sp-wt", linked()), row("sp-note")]).map(({ spaceId, nested }) => [
        spaceId,
        nested,
      ]),
    ).toEqual([
      ["sp-wt", false],
      ["sp-note", false],
    ]);
    expect(
      groupSpaces([
        row("sp-main", projection()),
        row("sp-wt", linked()),
        row(
          "sp-second",
          projection({
            checkout: {
              path: "/r/sigo",
              branch: "main",
              head: null,
              behind: null,
              linked: false,
            },
          }),
        ),
        row("sp-wt-2", linked("/r/sigo/.git", "/r/sigo-feat-2")),
      ]).map(({ spaceId, nested }) => [spaceId, nested]),
    ).toEqual([
      ["sp-main", false],
      ["sp-wt", true],
      ["sp-wt-2", true],
      ["sp-second", false],
    ]);
  });

  test("同名独立仓库按 Git 公共目录分开，不互相缩进", () => {
    const rows = groupSpaces([
      row("sp-a", projection({ commonDir: "/one/sigo/.git" })),
      row("sp-b-wt", linked("/two/sigo/.git", "/two/sigo-feat")),
    ]);
    expect(rows.map(({ spaceId, nested }) => [spaceId, nested])).toEqual([
      ["sp-a", false],
      ["sp-b-wt", false],
    ]);
  });

  test("不同 core 的同路径仓库各有独立身份", () => {
    const rows = groupSpaces([
      row("sp-a-main", projection(), "core-a"),
      row("sp-b-wt", linked(), "core-b"),
    ]);
    expect(rows.map(({ spaceId, nested }) => [spaceId, nested])).toEqual([
      ["sp-a-main", false],
      ["sp-b-wt", false],
    ]);
  });
});

describe("machineStatusText", () => {
  test("按 core 的状态词给文案，断开时写明分钟数", () => {
    expect(machineStatusText({ state: "connected", since: null })).toBe("在线");
    expect(machineStatusText({ state: "connecting", since: null })).toBe("正在重连…");
    expect(machineStatusText({ state: "needs_login", since: null })).toBe("需要重新登录");
    expect(machineStatusText({ state: "unreachable", since: null })).toBe("已断开");
    expect(machineStatusText({ state: "unreachable", since: 1_000 }, 1_000 + 3 * 60_000)).toBe(
      "已断开 3 分钟",
    );
  });
});

describe("spaceOrder", () => {
  test("按归组后的顺序给出每个 core 的 Space id", () => {
    const linkedProjection = projection({
      checkout: {
        path: "/r/sigo-feat",
        branch: "feat/x",
        head: null,
        behind: null,
        linked: true,
      },
    });
    const rows = groupSpaces([
      {
        coreId: "core",
        spaceId: "sp-wt",
        name: "工作树",
        core: undefined,
        nested: false,
        repository: spaceRepository(linkedProjection),
      },
      {
        coreId: "core",
        spaceId: "sp-main",
        name: "主检出",
        core: undefined,
        nested: false,
        repository: spaceRepository(projection()),
      },
    ]);
    expect(spaceOrder(rows)).toEqual(new Map([["core", ["sp-main", "sp-wt"]]]));
  });
});
