import { describe, expect, test } from "vitest";

import type { ComputerSpace } from "./computer-spaces.ts";
import {
  canSplit,
  createTerminalIntent,
  defaultTarget,
  createFailure,
  dialogComputers,
  parseWorktreeDraft,
  presetOf,
  terminalTargets,
  worktreeFailure,
} from "./new-terminal.ts";

const spaces: ComputerSpace[] = [
  {
    coreId: "core",
    spaceId: "sp-sigo",
    name: "sigo",
    core: undefined,
    nested: false,
    repository: {
      commonDir: "/r/sigo/.git",
      path: "/r/sigo",
      branch: "main",
      behind: undefined,
      linked: false,
      worktrees: [
        { path: "/r/sigo", branch: "main", head: "1234567" },
        { path: "/r/sigo.worktrees/sigo-13", branch: null, head: "abcdef0" },
      ],
    },
  },
  { coreId: "core", spaceId: "sp-misc", name: "misc", core: undefined, nested: false },
];

const home = { environmentId: "env-home", name: "MacBook Pro" };
const tokyo = { environmentId: "env-tokyo", name: "vps-tokyo" };
const tokyoSpaces: ComputerSpace[] = [
  { coreId: "core", spaceId: "sp-sigo", name: "sigo", core: undefined, nested: false },
];

describe("新建终端的落点", () => {
  test("有仓库的 Space 每个工作树一项，没有仓库的 Space 一项（主目录，标识为 null）", () => {
    const targets = terminalTargets(home, spaces);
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
    const targets = terminalTargets(home, spaces);
    const current = { environmentId: "env-home", coreId: "core", spaceId: "sp-sigo" };
    expect(
      defaultTarget(targets, { ...current, cwd: "/r/sigo.worktrees/sigo-13/src" })?.worktree,
    ).toBe("/r/sigo.worktrees/sigo-13");
    expect(defaultTarget(targets, { ...current, cwd: "/tmp" })?.worktree).toBe("/r/sigo");
    expect(
      defaultTarget(targets, { environmentId: "env-home", coreId: "core", spaceId: "sp-misc" })
        ?.spaceName,
    ).toBe("misc");
    expect(defaultTarget(targets, undefined)?.spaceName).toBe("sigo");
  });

  test("多台电脑的落点各带电脑名，键不冲突；默认落点按电脑区分同 id 的 Space", () => {
    const targets = [...terminalTargets(home, spaces), ...terminalTargets(tokyo, tokyoSpaces)];
    expect(new Set(targets.map(({ key }) => key)).size).toBe(targets.length);
    const remote = targets.at(-1);
    expect(remote).toMatchObject({
      environmentId: "env-tokyo",
      computer: "vps-tokyo",
      spaceId: "sp-sigo",
      worktree: null,
    });
    expect(
      defaultTarget(targets, { environmentId: "env-tokyo", coreId: "core", spaceId: "sp-sigo" }),
    ).toBe(remote);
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
  const [sigo, , misc] = terminalTargets(home, spaces);
  const focused = {
    environmentId: "env-home",
    coreId: "core",
    spaceId: "sp-sigo",
    tabId: "tb-1",
    paneId: "p-1",
  };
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

  test("另一台电脑上同 id 的 Space 不能拆分主区的焦点窗格，只能开新标签", () => {
    const [remote] = terminalTargets(tokyo, tokyoSpaces);
    if (!remote) throw new Error("targets");
    expect(canSplit(remote, focused)).toBe(false);
    expect(
      createTerminalIntent({
        id,
        target: remote,
        placement: "right",
        focused,
        command: "",
        name: "",
      }),
    ).toBeUndefined();
    expect(
      createTerminalIntent({ id, target: remote, placement: "tab", focused, command: "", name: "" })
        ?.placement,
    ).toEqual({ kind: "tab", spaceId: "sp-sigo" });
  });
});

describe("新建 worktree", () => {
  const [main, , misc] = terminalTargets(home, spaces);

  test("分支留空时用名字；名字和分支按线上规则粗筛", () => {
    expect(parseWorktreeDraft({ name: " sigo-23 ", branch: "" })).toEqual({
      newWorktree: { name: "sigo-23", branch: "sigo-23" },
    });
    expect(parseWorktreeDraft({ name: "sigo-23", branch: "feat/sigo-23" })).toEqual({
      newWorktree: { name: "sigo-23", branch: "feat/sigo-23" },
    });
    expect(parseWorktreeDraft({ name: "", branch: "x" })).toEqual({
      problem: "给新 worktree 起个名字。",
    });
    for (const name of ["../x", "/abs", "A", "a.b"])
      expect(parseWorktreeDraft({ name, branch: "ok" })).toEqual({
        problem: "worktree 名字只能用小写字母、数字、- 和 _，最多 32 位。",
      });
    for (const branch of ["-x", "@{-1}", "a b"])
      expect(parseWorktreeDraft({ name: "ok", branch })).toEqual({
        problem: "分支名不合法，换一个试试。",
      });
  });

  test("intent 带上 newWorktree；没有仓库的落点不能新建", () => {
    if (!main || !misc) throw new Error("缺少落点");
    const newWorktree = { name: "sigo-23", branch: "feat/sigo-23" };
    const base = {
      id: crypto.randomUUID(),
      placement: "tab",
      focused: undefined,
      command: "",
      name: "",
    } as const;
    expect(createTerminalIntent({ ...base, target: main, newWorktree })).toMatchObject({
      worktree: "/r/sigo",
      newWorktree,
    });
    expect(createTerminalIntent({ ...base, target: main })).not.toHaveProperty("newWorktree");
    expect(createTerminalIntent({ ...base, target: misc, newWorktree })).toBeUndefined();
  });

  test("环境错误码对应提示，未知码不给提示", () => {
    expect(worktreeFailure("worktree_exists")).toBe(
      "同名的 worktree 目录或分支已经存在，换个名字。",
    );
    expect(worktreeFailure("invalid_branch")).toBe("分支名不合法，换一个试试。");
    expect(worktreeFailure("toString")).toBeUndefined();
    expect(worktreeFailure(undefined)).toBeUndefined();
  });

  test("那台电脑不让本设备新建时给出原因，worktree 错误码照旧，未知码不给提示", () => {
    expect(createFailure("control_denied")).toBe("这台电脑没有让本设备新建终端。");
    expect(createFailure("approval_pending")).toBe("这台电脑还没批准本设备，批准后再新建。");
    expect(createFailure("invalid_branch")).toBe("分支名不合法，换一个试试。");
    expect(createFailure("constructor")).toBeUndefined();
    expect(createFailure(403)).toBeUndefined();
  });
});

describe("可选的电脑", () => {
  const directory = (environmentId: string, name: string) => ({
    environmentId,
    name,
    cores: [{ coreId: "core", name: "", terminals: [] }],
  });
  const computer = (
    environmentId: string,
    name: string,
    status: "online" | "offline" | "approval" | "refused",
    local = false,
  ) => ({
    environmentId,
    name,
    local,
    current: local,
    status,
    approvalCode: undefined,
    directory: directory(environmentId, name),
  });

  test("主区那台在前，其余只列在线的电脑；等批准、被拒、离线的不列", () => {
    const current = directory("env-home", "host");
    const listed = dialogComputers(current, [
      computer("env-home", "MacBook Pro", "online", true),
      computer("env-tokyo", "vps-tokyo", "online"),
      computer("env-wait", "waiting", "approval"),
      computer("env-no", "refused", "refused"),
      computer("env-off", "offline", "offline"),
    ]);
    expect(listed.map(({ environmentId, name }) => [environmentId, name])).toEqual([
      ["env-home", "MacBook Pro"],
      ["env-tokyo", "vps-tokyo"],
    ]);
    // Web 没有电脑列表时用目录里的名字。
    expect(dialogComputers(current, []).map(({ name }) => name)).toEqual(["host"]);
  });
});
