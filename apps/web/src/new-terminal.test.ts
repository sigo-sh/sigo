import { describe, expect, test } from "vitest";

import type { ComputerSpace } from "./computer-spaces.ts";
import {
  canSplit,
  createTerminalIntent,
  defaultTarget,
  presetOf,
  terminalTargets,
} from "./new-terminal.ts";

const spaces: ComputerSpace[] = [
  {
    coreId: "core",
    spaceId: "sp-sigo",
    name: "sigo",
    core: undefined,
    repository: {
      branch: "main",
      label: "main · 2 个 worktree",
      behind: undefined,
      worktrees: [
        { path: "/r/sigo", branch: "main", head: "1234567" },
        { path: "/r/sigo.worktrees/sigo-13", branch: null, head: "abcdef0" },
      ],
    },
  },
  { coreId: "core", spaceId: "sp-misc", name: "misc", core: undefined },
];

describe("新建终端的落点", () => {
  test("有仓库的 Space 每个工作树一项，没有仓库的 Space 一项（主目录，标识为 null）", () => {
    const targets = terminalTargets(spaces);
    expect(
      targets.map(({ spaceName, worktree, worktreeName, branch }) => [
        spaceName,
        worktree,
        worktreeName,
        branch,
      ]),
    ).toEqual([
      ["sigo", "/r/sigo", "sigo", "main"],
      ["sigo", "/r/sigo.worktrees/sigo-13", "sigo-13", "abcdef0"],
      ["misc", null, undefined, undefined],
    ]);
  });

  test("默认落点取焦点终端所在的工作树，不在工作树里时取该 Space 的主工作树", () => {
    const targets = terminalTargets(spaces);
    const current = { coreId: "core", spaceId: "sp-sigo" };
    expect(
      defaultTarget(targets, { ...current, cwd: "/r/sigo.worktrees/sigo-13/src" })?.worktree,
    ).toBe("/r/sigo.worktrees/sigo-13");
    expect(defaultTarget(targets, { ...current, cwd: "/tmp" })?.worktree).toBe("/r/sigo");
    expect(defaultTarget(targets, { coreId: "core", spaceId: "sp-misc" })?.spaceName).toBe("misc");
    expect(defaultTarget(targets, undefined)?.spaceName).toBe("sigo");
  });
});

describe("运行预设", () => {
  test("命令框正好是预设命令时选中该预设，空命令是 shell，改过就是自定义", () => {
    expect(presetOf("claude")).toBe("claude");
    expect(presetOf("  codex ")).toBe("codex");
    expect(presetOf("")).toBe("shell");
    expect(presetOf("claude --model opus")).toBeUndefined();
  });
});

describe("create-terminal intent", () => {
  const [sigo, , misc] = terminalTargets(spaces);
  const focused = { coreId: "core", spaceId: "sp-sigo", tabId: "tb-1", paneId: "p-1" };
  const id = "00000000-0000-4000-8000-000000000001";

  test("新标签带工作树标识、命令和任务名；空命令只开 shell，空任务名不带", () => {
    if (!sigo || !misc) throw new Error("targets");
    expect(
      createTerminalIntent({
        id,
        target: sigo,
        placement: "tab",
        focused,
        command: " claude --model opus ",
        name: " SIGO-23 实现 ",
      }),
    ).toEqual({
      kind: "create-terminal",
      id,
      placement: { kind: "tab", spaceId: "sp-sigo" },
      run: { kind: "command", command: "claude --model opus" },
      worktree: "/r/sigo",
      name: "SIGO-23 实现",
    });
    expect(
      createTerminalIntent({ id, target: misc, placement: "tab", focused, command: "", name: "" }),
    ).toEqual({
      kind: "create-terminal",
      id,
      placement: { kind: "tab", spaceId: "sp-misc" },
      run: { kind: "shell" },
      worktree: null,
    });
  });

  test("拆分作用于焦点窗格；落点不在焦点窗格的 Space 时不能拆分", () => {
    if (!sigo || !misc) throw new Error("targets");
    expect(
      createTerminalIntent({ id, target: sigo, placement: "down", focused, command: "", name: "" })
        ?.placement,
    ).toEqual({
      kind: "split",
      spaceId: "sp-sigo",
      tabId: "tb-1",
      paneId: "p-1",
      direction: "down",
    });
    expect(canSplit(misc, focused)).toBe(false);
    expect(
      createTerminalIntent({
        id,
        target: misc,
        placement: "right",
        focused,
        command: "",
        name: "",
      }),
    ).toBeUndefined();
    expect(canSplit(sigo, undefined)).toBe(false);
  });
});
