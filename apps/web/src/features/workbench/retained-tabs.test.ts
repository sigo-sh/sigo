import type { LayoutDocument } from "@sigo/layout/contract";
import { describe, expect, it } from "vitest";

import { planRetainedTabs, prewarmOrder } from "./retained-tabs.ts";

type Space = LayoutDocument["spaces"][number];

function block(id: string) {
  return { id, type: "block" as const, content: { terminal: id } };
}

function quad(id: string) {
  return {
    id,
    name: id,
    root: {
      id: `${id}-root`,
      type: "row" as const,
      children: [block(`${id}-1`), block(`${id}-2`), block(`${id}-3`), block(`${id}-4`)],
    },
  };
}

const spaces: Space[] = [
  { id: "a", name: "A", folder: "", tabs: [quad("a1"), quad("a2"), quad("a3")] },
  { id: "b", name: "B", folder: "", tabs: [quad("b1"), quad("b2")] },
];
const key = (spaceId: string, tabId: string) => ({ spaceId, tabId });
const big = { maxPanes: 100, maxBytes: 1024 * 1024 * 1024, canvasBytes: () => 0 };

describe("prewarmOrder", () => {
  it("所选标签的相邻标签先于更远的标签", () => {
    expect(prewarmOrder(spaces, "a", new Map(), "a3").slice(0, 3)).toEqual([
      key("a", "a3"),
      key("a", "a2"),
      key("a", "a1"),
    ]);
  });

  it("当前 Space 的标签排在前面，其余按布局顺序", () => {
    expect(prewarmOrder(spaces, "b")).toEqual([
      key("b", "b1"),
      key("b", "b2"),
      key("a", "a1"),
      key("a", "a2"),
      key("a", "a3"),
    ]);
  });

  it("其他 Space 只准备侧栏将打开的标签，已删除的记忆回退到首标签", () => {
    expect(prewarmOrder(spaces, "b", new Map([["a", "a2"]]))).toEqual([
      key("b", "b1"),
      key("b", "b2"),
      key("a", "a2"),
    ]);
    expect(prewarmOrder(spaces, "b", new Map([["a", "deleted"]])).at(-1)).toEqual(key("a", "a1"));
  });
});

describe("planRetainedTabs", () => {
  it("明确指向的目标先于最近保留，正在打开的目标始终独占其预算", () => {
    const options = {
      spaces,
      selected: key("a", "a1"),
      candidates: [key("b", "b2")],
      priority: key("a", "a3"),
      warm: [key("a", "a3")],
      discarded: [],
      ...big,
      maxPanes: 4,
    };
    expect(planRetainedTabs(options).panels.map(({ tab }) => tab.id)).toEqual(["a1", "a3"]);
    const plan = planRetainedTabs({
      ...options,
      scene: {
        target: key("b", "b1"),
        switching: true,
        windowPixels: 1,
        limit: { panes: 8, bytes: big.maxBytes },
      },
    });
    expect(plan.panels.map(({ tab }) => tab.id)).toEqual(["a1", "b1"]);
  });

  it("交接前把整个目标签和可见标签同时扣账，回收装不下的后台；峰值超限就保留当前标签", () => {
    const options = {
      spaces,
      selected: key("a", "a1"),
      candidates: [key("b", "b1"), key("a", "a2")],
      warm: [],
      discarded: [],
      ...big,
      scene: {
        target: key("b", "b1"),
        switching: true,
        windowPixels: 1024,
        limit: { bytes: big.maxBytes, panes: 8 },
      },
    };
    const plan = planRetainedTabs(options);
    expect(plan.panels.map(({ tab }) => tab.id)).toEqual(["a1", "b1"]);
    expect(plan.scene?.remainingPanes).toBe(0);
    expect(plan.recent).toEqual([key("b", "b1")]);
    const denied = planRetainedTabs({
      ...options,
      scene: { ...options.scene, limit: { bytes: big.maxBytes, panes: 7 } },
    });
    expect(denied.panels.map(({ tab }) => tab.id)).toEqual(["a1"]);
    expect(denied.scene?.fits).toBe(false);
  });

  it("选中的标签可见，最近标签先于预热标签，同一标签只挂一次", () => {
    const plan = planRetainedTabs({
      spaces,
      selected: key("a", "a1"),
      candidates: [key("b", "b2")],
      warm: prewarmOrder(spaces, "a"),
      discarded: [],
      ...big,
    });
    expect(
      plan.panels.map(({ tab, visible, warm, retainCanvas }) => [
        tab.id,
        visible,
        warm,
        retainCanvas,
      ]),
    ).toEqual([
      ["a1", true, false, true],
      ["b2", false, false, true],
      ["a2", false, true, true],
      ["a3", false, true, true],
      ["b1", false, true, true],
    ]);
    // 预热标签没被看过，不进最近历史。
    expect(plan.recent).toEqual([key("b", "b2")]);
  });

  it("按整标签计入窗格预算，超出的那个及之后都不挂", () => {
    const plan = planRetainedTabs({
      spaces,
      selected: key("a", "a1"),
      candidates: [],
      warm: prewarmOrder(spaces, "a"),
      discarded: [],
      maxPanes: 9,
      maxBytes: big.maxBytes,
      canvasBytes: () => 0,
    });
    expect(plan.panels.map(({ tab }) => tab.id)).toEqual(["a1", "a2", "a3"]);
  });

  it("画布字节计入预算：装不下的标签只留仿真状态；连状态都装不下时预热跳过、最近截断", () => {
    const mib = 1024 * 1024;
    const heavy = (key: { tabId: string }) => (key.tabId === "a2" ? 100 * mib : 0);
    const warmPlan = planRetainedTabs({
      spaces,
      selected: key("a", "a1"),
      candidates: [],
      warm: prewarmOrder(spaces, "a"),
      discarded: [],
      maxPanes: 100,
      maxBytes: 64 * mib,
      canvasBytes: heavy,
    });
    // 每窗格状态预留 4 MiB：a2 的画布 100 MiB 装不下，只留状态（16 MiB）；a3、b1、b2 各 16 MiB 正好用完。
    expect(warmPlan.panels.map(({ tab, retainCanvas }) => [tab.id, retainCanvas])).toEqual([
      ["a1", true],
      ["a2", false],
      ["a3", true],
      ["b1", true],
      ["b2", true],
    ]);
    const tight = planRetainedTabs({
      spaces,
      selected: key("a", "a1"),
      candidates: [key("a", "a2"), key("a", "a3")],
      warm: [],
      discarded: [],
      maxPanes: 100,
      maxBytes: 20 * mib,
      canvasBytes: () => 0,
    });
    // 最近标签：a2 放得下，a3 的状态放不下，截断。
    expect(tight.panels.map(({ tab }) => tab.id)).toEqual(["a1", "a2"]);
    const warmSkip = planRetainedTabs({
      spaces: [
        ...spaces,
        { id: "c", name: "C", folder: "", tabs: [{ id: "c1", name: "c1", root: block("c1") }] },
      ],
      selected: key("a", "a1"),
      candidates: [],
      warm: [key("a", "a2"), key("c", "c1")],
      discarded: [],
      maxPanes: 3,
      maxBytes: 64 * mib,
      canvasBytes: () => 0,
    });
    // 预热：四窗格的 a2 超出窗格数被跳过，单窗格的 c1 照样挂上。
    expect(warmSkip.panels.map(({ tab }) => tab.id)).toEqual(["a1", "c1"]);
  });

  it("被后台输出量回收过的标签不再预热", () => {
    const plan = planRetainedTabs({
      spaces,
      selected: key("a", "a1"),
      candidates: [],
      warm: prewarmOrder(spaces, "a"),
      discarded: [key("a", "a2")],
      ...big,
    });
    expect(plan.panels.map(({ tab }) => tab.id)).toEqual(["a1", "a3", "b1", "b2"]);
  });

  it("预算为零时只挂选中的标签", () => {
    const plan = planRetainedTabs({
      spaces,
      selected: key("a", "a1"),
      candidates: [key("a", "a2")],
      warm: prewarmOrder(spaces, "a"),
      discarded: [],
      maxPanes: 0,
      maxBytes: big.maxBytes,
      canvasBytes: () => 0,
    });
    expect(plan.panels.map(({ tab }) => tab.id)).toEqual(["a1"]);
    expect(plan.recent).toEqual([]);
  });
});
