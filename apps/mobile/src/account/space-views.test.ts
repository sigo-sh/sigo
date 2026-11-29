import type { ComputerSpace, LayoutView } from "@sigo/layout/client";
import type { TerminalDirectory } from "@sigo/terminals/contract";
import { describe, expect, test } from "vitest";

import { spaceCards, spaceCounts, spaceTabs, tabDisplayName } from "./space-views.ts";

const directory: TerminalDirectory = {
  environmentId: "env-a",
  name: "MacBook Pro",
  cores: [
    {
      coreId: "core-a",
      name: "default",
      terminals: [
        { address: "t1", name: "编辑器", title: "", state: "live" },
        { address: "t2", name: null, title: "日志", state: "finished" },
      ],
    },
  ],
};

const layout: LayoutView = {
  version: 7,
  value: {
    spaces: [
      {
        id: "sp-main",
        name: "sigo",
        folder: "/repos/sigo",
        tabs: [
          {
            id: "tab-a",
            name: "开发",
            root: {
              id: "row-a",
              type: "row",
              children: [
                { id: "pane-a", type: "block", content: { terminal: "t1" } },
                { id: "pane-b", type: "block", content: { terminal: "t2" } },
              ],
            },
          },
          {
            id: "tab-b",
            name: null,
            root: { id: "pane-c", type: "block", content: { terminal: "t9" } },
          },
        ],
      },
    ],
  },
};

function space(spaceId: string, nested: boolean): ComputerSpace {
  return {
    coreId: "core-a",
    spaceId,
    name: spaceId,
    core: undefined,
    nested,
  };
}

describe("spaceTabs", () => {
  test("按布局顺序给出标签和窗格，终端目录里的名字与运行状态对齐", () => {
    expect(spaceTabs(layout, "sp-main", directory, "core-a")).toEqual([
      {
        id: "tab-a",
        name: "开发",
        panes: [
          { address: "t1", label: "编辑器", live: true },
          { address: "t2", label: "日志", live: false },
        ],
      },
      {
        id: "tab-b",
        name: "标签 2",
        panes: [{ address: "t9", label: "t9", live: false }],
      },
    ]);
  });

  test("布局里没有这个 Space 时返回空，不把目录终端当成 Space", () => {
    expect(spaceTabs(layout, "sp-gone", directory, "core-a")).toEqual([]);
    expect(spaceTabs(undefined, "sp-main", directory, "core-a")).toEqual([]);
  });
});

describe("tabDisplayName", () => {
  test("显式名优先，空名按序号补", () => {
    expect(tabDisplayName({ name: " 开发 " }, 0)).toBe("开发");
    expect(tabDisplayName({ name: " " }, 3)).toBe("标签 4");
  });
});

describe("spaceCards", () => {
  test("关联工作树跟在主检出 Space 后，作为同一张卡片的子行", () => {
    expect(
      spaceCards([space("sp-main", false), space("sp-wt", true), space("sp-note", false)]),
    ).toEqual([
      { space: space("sp-main", false), worktrees: [space("sp-wt", true)] },
      { space: space("sp-note", false), worktrees: [] },
    ]);
  });

  test("没有主检出 Space 时关联工作树自己是一张卡片", () => {
    expect(spaceCards([space("sp-wt", false)])).toEqual([
      { space: space("sp-wt", false), worktrees: [] },
    ]);
  });
});

describe("spaceCounts", () => {
  test("统计标签和窗格，一个窗格一个终端", () => {
    expect(spaceCounts(layout, "sp-main")).toEqual({ tabs: 2, panes: 3 });
    expect(spaceCounts(layout, "sp-gone")).toEqual({ tabs: 0, panes: 0 });
  });
});
