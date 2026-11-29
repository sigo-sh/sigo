import type { LayoutSnapshot } from "@sigo/layout/contract";
import { describe, expect, test } from "vitest";

import { firstPaneInSpace, newSpaceIntent } from "./create-space.ts";

// 一步新建 Space（SIGO-197）：intent 不带名称、带目标机上焦点终端的 cwd；回执里找到首个窗格交给焦点。

const ID = "0b9f3c1e-2a4d-4e8f-9a6b-1c2d3e4f5a6b";

test("新建 intent：空名称（自动命名）、登录 shell、只带 cwd，不给 worktree", () => {
  expect(newSpaceIntent(ID, "/repos/herdbeat")).toEqual({
    kind: "create-terminal",
    id: ID,
    placement: { kind: "space", folder: "/repos/herdbeat" },
    run: { kind: "shell" },
    worktree: null,
  });
  // 目标机上没有焦点终端：不写 folder，由环境退回主目录。
  expect(newSpaceIntent(ID, undefined)).toMatchObject({ placement: { kind: "space" } });
  expect(newSpaceIntent(ID, undefined).placement).not.toHaveProperty("folder");
});

describe("firstPaneInSpace", () => {
  const block = (id: string) => ({ id, type: "block", content: { terminal: `t-${id}` } });
  const snapshot = (spaces: NonNullable<LayoutSnapshot["value"]>): LayoutSnapshot => ({
    version: 1,
    value: spaces,
  });

  test("优先用新建算出的窗格，外部客户端先挂载时退回第一个标签的第一个窗格", () => {
    const value = {
      spaces: [
        {
          id: "sp-other",
          tabs: [
            { id: "tb-other", root: { id: "tb-other", type: "row", children: [block("p-x")] } },
          ],
        },
        {
          id: "sp-new",
          tabs: [
            {
              id: "tb-new",
              root: {
                id: "tb-new",
                type: "column",
                children: [block("p-adopted"), block("p-ours")],
              },
            },
          ],
        },
      ],
    };
    expect(firstPaneInSpace(snapshot(value), "sp-new", "p-ours")).toEqual({
      paneId: "p-ours",
      tabId: "tb-new",
    });
    expect(firstPaneInSpace(snapshot(value), "sp-new", "p-missing")).toEqual({
      paneId: "p-adopted",
      tabId: "tb-new",
    });
  });

  test("Space 不在回执里（被外部客户端改名/挪走）时不强行聚焦", () => {
    expect(firstPaneInSpace(snapshot({ spaces: [] }), "sp-new", "p-ours")).toEqual({
      paneId: undefined,
      tabId: undefined,
    });
  });
});
