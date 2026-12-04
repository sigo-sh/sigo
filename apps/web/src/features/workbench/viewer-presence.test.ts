import { expect, test } from "vitest";

import { focusedBranchLabel, onlineLabel, viewerNames, viewersLabel } from "./viewer-presence.ts";

const PROJECTION = {
  commonDir: "/work/sigo/.git",
  branch: "main",
  head: "1a2b3c4",
  behind: null,
  worktrees: [
    { path: "/work/sigo", branch: "main", head: "1a2b3c4" },
    { path: "/work/sigo/.worktrees/sigo-13", branch: "feat/sigo-13", head: "5d6e7f8" },
    { path: "/work/sigo-detached", branch: null, head: "9a8b7c6" },
  ],
  checkout: {
    path: "/work/sigo",
    branch: "main",
    head: null,
    behind: null,
    linked: false,
  },
};

test("各窗格的查看者合并去重，桌面和 Web 对「这台电脑」的叫法不同", () => {
  const phone = { kind: "device", name: "iPhone" } as const;
  expect(viewerNames([[phone], [phone, { kind: "device", name: null }]], true)).toEqual([
    "iPhone",
    "另一台设备",
  ]);
  expect(viewerNames([[{ kind: "computer" }]], false)).toEqual(["这台电脑"]);
  expect(viewerNames([[], []], false)).toEqual([]);
});

test("在场文案：一个、两个、更多，以及没人在看", () => {
  expect(viewersLabel([])).toBeUndefined();
  expect(viewersLabel(["iPhone"])).toBe("iPhone 正在查看");
  expect(viewersLabel(["这台电脑"])).toBe("这台电脑 正在查看");
  expect(viewersLabel(["iPhone", "iPad"])).toBe("iPhone、iPad 正在查看");
  expect(viewersLabel(["这台电脑", "另一台设备"])).toBe("这台电脑、另一台设备 正在查看");
  expect(viewersLabel(["iPhone", "iPad", "Ada 的 iPhone"])).toBe("iPhone 等 3 台设备正在查看");
  expect(viewersLabel(["这台电脑", "iPhone", "iPad"])).toBe("这台电脑 等 3 台设备正在查看");
  expect(onlineLabel(2)).toBe("2 台电脑在线");
});

test("焦点终端的 worktree · 分支：取包含 cwd 的最深工作树，分离 HEAD 写短提交号", () => {
  expect(focusedBranchLabel(PROJECTION, "/work/sigo/src")).toBe("sigo · main");
  expect(focusedBranchLabel(PROJECTION, "/work/sigo/.worktrees/sigo-13/apps")).toBe(
    "sigo-13 · feat/sigo-13",
  );
  expect(focusedBranchLabel(PROJECTION, "/work/sigo-detached")).toBe("sigo-detached · 9a8b7c6");
  expect(focusedBranchLabel(PROJECTION, "/elsewhere")).toBeUndefined();
  expect(focusedBranchLabel(PROJECTION, null)).toBeUndefined();
  expect(focusedBranchLabel(undefined, "/work/sigo")).toBeUndefined();
});
