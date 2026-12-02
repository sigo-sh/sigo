import { describe, expect, it } from "vitest";

import {
  inboxRowSelected,
  pendingChoice,
  selectedTabFor,
  spaceRowSelected,
  type PendingChoice,
} from "./pending-choice.ts";
import type { WindowSceneIntent, WindowSceneTarget } from "./window-scene.ts";

const reference = { environmentId: "env", coreId: "core", address: "t1" };
const space = { environmentId: "env", coreId: "core", spaceId: "s1" };
const workspace = { kind: "workspace", ...space, tabId: "b" } as const;

function intent(choice?: WindowSceneTarget): WindowSceneIntent {
  return {
    ...(choice && { choice }),
    resolve: () => workspace,
    navigate: () => Promise.resolve(),
  };
}

function opening(choice: WindowSceneTarget | undefined, target?: WindowSceneTarget) {
  return pendingChoice({
    phase: "opening",
    slot: 0,
    request: {
      intent: intent(choice),
      signal: new AbortController().signal,
      ...(target && { target }),
    },
  });
}

describe("pendingChoice", () => {
  it("只在准备中返回选择", () => {
    const request = { intent: intent(workspace), signal: new AbortController().signal };
    expect(pendingChoice({ phase: "published", slot: 0, request })).toBeUndefined();
    expect(pendingChoice({ phase: "failed", slot: 0, request })).toBeUndefined();
    expect(pendingChoice({ phase: "idle", slot: 0 })).toBeUndefined();
  });

  it("入口没带选择时用解析后的目标；都没有时没有选择", () => {
    expect(opening(undefined, workspace)?.choice).toEqual(workspace);
    expect(opening(undefined)).toBeUndefined();
  });
});

describe("inboxRowSelected", () => {
  const pending: PendingChoice = { choice: { kind: "terminal", reference }, target: undefined };

  it("没有准备中的选择时跟随已提交的场景", () => {
    expect(inboxRowSelected(undefined, reference, true)).toBe(true);
    expect(inboxRowSelected(undefined, reference, false)).toBe(false);
  });

  it("点了终端后只高亮它，旧的当前行让出底色", () => {
    expect(inboxRowSelected(pending, reference, false)).toBe(true);
    expect(inboxRowSelected(pending, { ...reference, address: "t2" }, true)).toBe(false);
  });

  it("点了工作区时 Inbox 不高亮任何行", () => {
    expect(inboxRowSelected({ choice: workspace, target: workspace }, reference, true)).toBe(false);
  });
});

describe("spaceRowSelected", () => {
  it("目标工作区已知时跟随它", () => {
    const pending = { choice: workspace, target: undefined };
    expect(spaceRowSelected(pending, space, false)).toBe(true);
    expect(spaceRowSelected(pending, { ...space, spaceId: "s2" }, true)).toBe(false);
  });

  it("Inbox 解析出窗格后跟随它所在的 Space", () => {
    const pending: PendingChoice = { choice: { kind: "terminal", reference }, target: workspace };
    expect(spaceRowSelected(pending, space, false)).toBe(true);
  });

  it("Inbox 还没解析出 Space 时保持已显示的选择", () => {
    const pending: PendingChoice = { choice: { kind: "terminal", reference }, target: undefined };
    expect(spaceRowSelected(pending, space, true)).toBe(true);
    expect(spaceRowSelected(pending, { ...space, spaceId: "s2" }, false)).toBe(false);
  });

  it("另一台电脑的同名 Space 不算", () => {
    const pending = { choice: workspace, target: undefined };
    expect(spaceRowSelected(pending, { ...space, environmentId: "other" }, false)).toBe(false);
  });
});

describe("selectedTabFor", () => {
  it("同一 Space 内换 Tab 时提前切到目标", () => {
    expect(selectedTabFor({ choice: workspace, target: undefined }, space, "a")).toBe("b");
  });

  it("去别的 Space 或目标没指定 Tab 时保持已提交的 Tab", () => {
    const other = { ...workspace, spaceId: "s2" };
    expect(selectedTabFor({ choice: other, target: undefined }, space, "a")).toBe("a");
    const noTab = { kind: "workspace", ...space } as const;
    expect(selectedTabFor({ choice: noTab, target: undefined }, space, "a")).toBe("a");
    expect(selectedTabFor(undefined, space, "a")).toBe("a");
  });
});
