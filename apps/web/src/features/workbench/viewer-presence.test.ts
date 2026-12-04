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

test("viewerNames deduplicates across panes and formats local owner per host", () => {
  const phone = { kind: "device", name: "iPhone" } as const;
  expect(viewerNames([[phone], [phone, { kind: "device", name: null }]], true)).toEqual([
    "iPhone",
    "Another device",
  ]);
  expect(viewerNames([[{ kind: "computer" }]], false)).toEqual(["This computer"]);
  expect(viewerNames([[], []], false)).toEqual([]);
});

test("viewersLabel and onlineLabel format one, two, many, and empty presence", () => {
  expect(viewersLabel([])).toBeUndefined();
  expect(viewersLabel(["iPhone"])).toBe("iPhone is observing");
  expect(viewersLabel(["This computer"])).toBe("This computer is observing");
  expect(viewersLabel(["iPhone", "iPad"])).toBe("iPhone and iPad are observing");
  expect(viewersLabel(["This computer", "Another device"])).toBe(
    "This computer and Another device are observing",
  );
  expect(viewersLabel(["iPhone", "iPad", "Ada's iPhone"])).toBe(
    "iPhone and 2 other devices are observing",
  );
  expect(viewersLabel(["This computer", "iPhone", "iPad"])).toBe(
    "This computer and 2 other devices are observing",
  );
  expect(onlineLabel(1)).toBe("1 computer online");
  expect(onlineLabel(2)).toBe("2 computers online");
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
