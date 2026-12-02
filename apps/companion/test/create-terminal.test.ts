import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { RepositoryProjector } from "@sigo/environment/server";
import type { LayoutEdit, LayoutIntent } from "@sigo/layout/contract";
import { layoutEditSchema, layoutIds } from "@sigo/layout/contract";
import { createTerminal, type CoreDocuments, type TerminalLauncher } from "@sigo/layout/server";
import { describe, expect, test } from "vitest";

import { coreTerminalLauncher } from "../src/workbench.ts";
import { memoryDocuments } from "./memory-documents.ts";

// 新建终端（ADR-0008，SIGO-111）的布局 server：create-terminal 先开终端再写布局，写布局失败时收回刚开的终端；
// 工作树标识只认 Space 所在仓库投影里的工作树。文档是按 doc.set 语义的内存替身；新终端的 cwd、进程、labels 和
// 登录 shell 的 PATH 在真实 core 上核对，见 tooling/tests/create-terminal.spec.ts。

const SHELL = "/bin/zsh";

const seed = {
  spaces: [
    {
      id: "sp-a",
      name: "sigo",
      folder: "",
      tabs: [
        {
          id: "tb-1",
          name: "收尾",
          root: {
            id: "tb-1",
            type: "row",
            children: [{ id: "p-1", type: "block", content: { terminal: "t7" } }],
          },
        },
      ],
    },
  ],
  futureLayout: { keep: true },
};

type CreateEdit = LayoutEdit & { intent: Extract<LayoutIntent, { kind: "create-terminal" }> };

function create(
  version: number,
  intent: Omit<CreateEdit["intent"], "kind" | "id"> & { id?: string },
) {
  // 经线上 schema 解析，和环境收到的请求体一样。
  const edit = layoutEditSchema.parse({
    coreId: "core",
    version,
    intent: { kind: "create-terminal", id: crypto.randomUUID(), ...intent },
  });
  if (edit.intent.kind !== "create-terminal") throw new Error("not create-terminal");
  return { ...edit, intent: edit.intent };
}

/** 记下开过和收回的终端；cwd 固定返回 /work（工作树解析由下面的仓库用例单独验）。 */
function fakeLauncher(cwd: (worktree: string | null) => string | undefined = () => "/work") {
  const runs: { argv: string[]; cwd: string | null; labels: Record<string, string> }[] = [];
  const kills: string[] = [];
  const launcher: TerminalLauncher = {
    cwd: async (_space, worktree) => cwd(worktree),
    addWorktree: async () => ({ rejected: "failed" }),
    run: async (request) => {
      runs.push(request);
      return { address: `t${100 + runs.length}`, cwd: request.cwd ?? "/work" };
    },
    kill: async (address) => {
      kills.push(address);
    },
  };
  return { launcher, runs, kills };
}

// 断言里按路径取未知字段。
type Loose = any;

describe("create-terminal 接布局文档", () => {
  const setup = () => {
    const layout = memoryDocuments(seed);
    return { ...layout, document: (): Loose => layout.current() };
  };

  test("直接拆分沿用源终端前台目录，目录失效时从目标机主目录启动", async () => {
    const root = mkdtempSync(join(tmpdir(), "sigo-split-"));
    try {
      const subdirectory = join(root, "subdirectory");
      mkdirSync(subdirectory);
      const runs: { argv: readonly string[]; cwd: string | null }[] = [];
      const launcher = coreTerminalLauncher(
        {
          terminal: async (address) =>
            address === "t7" ? { cwd: root, foreground: { cwd: subdirectory } } : undefined,
          run: async ({ argv, cwd }) => {
            runs.push({ argv, cwd });
            return `t${100 + runs.length}`;
          },
          kill: async () => {},
        },
        undefined,
        "core",
        AbortSignal.timeout(10_000),
        root,
      );
      const { documents } = setup();
      const placement = {
        kind: "split-current-directory",
        spaceId: "sp-a",
        tabId: "tb-1",
        paneId: "p-1",
        direction: "right",
        terminal: "t7",
      } as const;
      await createTerminal(
        documents,
        launcher,
        SHELL,
        create(1, {
          placement,
          run: { kind: "shell" },
          worktree: null,
        }),
      );
      rmSync(subdirectory, { recursive: true });
      await createTerminal(
        documents,
        launcher,
        SHELL,
        create(2, {
          placement,
          run: { kind: "shell" },
          worktree: null,
        }),
      );
      expect(runs).toEqual([
        { argv: [SHELL, "-l"], cwd: subdirectory },
        { argv: [SHELL, "-l"], cwd: root },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("机器目标直接拆分时由远端 core 选择 shell 和主目录", async () => {
    const runs: { argv: readonly string[]; cwd: string | null }[] = [];
    const launcher = coreTerminalLauncher(
      {
        machine: {
          id: "remote-core",
          name: "remote",
          state: "connected",
          sourceCoreId: "core",
          since_ms: null,
          why: null,
          host: null,
          version: null,
          exec: async ({ argv }) => {
            expect(argv).toEqual(["printenv", "HOME"]);
            return {
              code: 0,
              timedOut: false,
              truncated: false,
              stdout: Buffer.from("/home/remote\n"),
              stderr: Buffer.alloc(0),
            };
          },
        },
        terminal: async () => undefined,
        run: async ({ argv, cwd }) => {
          runs.push({ argv, cwd });
          return "t101";
        },
        kill: async () => {},
      },
      undefined,
      "remote-core",
      AbortSignal.timeout(10_000),
      "/local/home",
    );
    const { documents } = setup();
    await createTerminal(
      documents,
      launcher,
      SHELL,
      create(1, {
        placement: {
          kind: "split-current-directory",
          spaceId: "sp-a",
          tabId: "tb-1",
          paneId: "p-1",
          terminal: "t7",
          direction: "right",
        },
        run: { kind: "shell" },
        worktree: null,
      }),
    );
    expect(runs).toEqual([{ argv: [], cwd: "/home/remote" }]);
  });

  test("新标签：登录 shell 包住命令，labels 带 Space 和任务名，标签名和窗格标题是任务名", async () => {
    const { launcher, runs, kills } = fakeLauncher();
    const { documents, document } = setup();
    const edit = create(1, {
      placement: { kind: "tab", spaceId: "sp-a" },
      run: { kind: "command", command: "claude --model opus" },
      worktree: "/repo",
      name: "SIGO-23 实现",
    });
    const result = await createTerminal(documents, launcher, SHELL, edit);
    expect(result).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 2 } });
    expect(runs).toEqual([
      {
        argv: ["/bin/zsh", "-l", "-c", "claude --model opus"],
        cwd: "/work",
        labels: {
          "herdr.space": "sp-a",
          "herdr.tab": layoutIds(edit.intent).tabId,
          "herdr.seen": "0",
          "sigo.name": "SIGO-23 实现",
        },
      },
    ]);
    expect(kills).toEqual([]);
    const { tabId, paneId } = layoutIds(edit.intent);
    const { value } = document();
    expect(value.futureLayout).toEqual({ keep: true });
    expect(value.spaces[0].tabs.map(({ id }: { id: string }) => id)).toEqual(["tb-1", tabId]);
    expect(value.spaces[0].tabs[1]).toMatchObject({
      name: "SIGO-23 实现",
      root: {
        children: [
          { id: paneId, type: "block", title: "SIGO-23 实现", content: { terminal: "t101" } },
        ],
      },
    });
  });

  test("拆分：向右放进 row、向下放进 column；只开 shell 时不带 -c", async () => {
    const { launcher, runs } = fakeLauncher();
    const { documents, document } = setup();
    const right = create(1, {
      placement: {
        kind: "split",
        spaceId: "sp-a",
        tabId: "tb-1",
        paneId: "p-1",
        direction: "right",
      },
      run: { kind: "shell" },
      worktree: null,
    });
    await createTerminal(documents, launcher, SHELL, right);
    const down = create(2, {
      placement: {
        kind: "split",
        spaceId: "sp-a",
        tabId: "tb-1",
        paneId: layoutIds(right.intent).paneId,
        direction: "down",
      },
      run: { kind: "command", command: "codex" },
      worktree: null,
    });
    await createTerminal(documents, launcher, SHELL, down);
    expect(runs.map(({ argv }) => argv)).toEqual([
      ["/bin/zsh", "-l"],
      ["/bin/zsh", "-l", "-c", "codex"],
    ]);
    const { value } = document();
    const tabRoot = value.spaces[0].tabs[0].root;
    expect(tabRoot.children[0]).toMatchObject({
      id: layoutIds(right.intent).groupId,
      type: "row",
      children: [
        { id: "p-1" },
        {
          id: layoutIds(down.intent).groupId,
          type: "column",
          children: [
            { id: layoutIds(right.intent).paneId, content: { terminal: "t101" } },
            { id: layoutIds(down.intent).paneId, content: { terminal: "t102" } },
          ],
        },
      ],
    });
  });

  test("新 Space：开在主目录，labels 写新 Space 的 id", async () => {
    const { launcher, runs } = fakeLauncher((worktree) =>
      worktree === null ? "/home" : undefined,
    );
    const { documents, document } = setup();
    const edit = create(1, {
      placement: { kind: "space", name: "排查" },
      run: { kind: "shell" },
      worktree: null,
    });
    await createTerminal(documents, launcher, SHELL, edit);
    const { spaceId, paneId } = layoutIds(edit.intent);
    expect(runs).toEqual([
      {
        argv: ["/bin/zsh", "-l"],
        cwd: "/home",
        labels: {
          "herdr.space": spaceId,
          "herdr.tab": layoutIds(edit.intent).tabId,
          "herdr.seen": "0",
        },
      },
    ]);
    const { value } = document();
    expect(value.spaces[1]).toMatchObject({
      id: spaceId,
      name: "排查",
      tabs: [{ root: { children: [{ id: paneId, content: { terminal: "t101" } }] } }],
    });
  });

  // 冲突重放、目标被删、重试用完见 create-terminal-placement.test.ts。
  test("新 Space 带 folder（SIGO-197）：用客户端给的实际 cwd，写进 folder；名称留空按目录自动命名", async () => {
    const runs: { cwd: string | null }[] = [];
    const launcher: TerminalLauncher = {
      cwd: async () => "/home",
      folder: async (path) => (path === "/repo/feature" ? path : undefined),
      addWorktree: async () => ({ rejected: "failed" }),
      run: async (request) => {
        runs.push({ cwd: request.cwd });
        return { address: "t42", cwd: request.cwd ?? "/home" };
      },
      kill: async () => {},
    };
    const { documents, document } = setup();
    const edit = create(1, {
      placement: { kind: "space", folder: "/repo/feature" },
      run: { kind: "shell" },
      worktree: null,
    });
    await createTerminal(documents, launcher, SHELL, edit);
    expect(runs).toEqual([{ cwd: "/repo/feature" }]);
    const { spaceId } = layoutIds(edit.intent);
    const space = document().value.spaces.find(({ id }: { id: string }) => id === spaceId);
    expect(space).toMatchObject({ id: spaceId, folder: "/repo/feature" });
    expect(space.name).toBeUndefined();
  });

  test("新 Space 的 folder 在目标机上不可用：退回主目录，folder 写实际启动目录", async () => {
    const runs: { cwd: string | null }[] = [];
    const launcher: TerminalLauncher = {
      cwd: async () => "/home",
      folder: async () => undefined,
      addWorktree: async () => ({ rejected: "failed" }),
      run: async (request) => {
        runs.push({ cwd: request.cwd });
        return { address: "t43", cwd: request.cwd ?? "/home" };
      },
      kill: async () => {},
    };
    const { documents, document } = setup();
    const edit = create(1, {
      placement: { kind: "space", folder: "/gone" },
      run: { kind: "shell" },
      worktree: null,
    });
    await createTerminal(documents, launcher, SHELL, edit);
    expect(runs).toEqual([{ cwd: "/home" }]);
    const { spaceId } = layoutIds(edit.intent);
    expect(document().value.spaces.find(({ id }: { id: string }) => id === spaceId)).toMatchObject({
      folder: "/home",
    });
  });

  test("启动失败：错误抛给调用方，布局不变（没有可收回的终端）", async () => {
    const killed: string[] = [];
    const launcher: TerminalLauncher = {
      cwd: async () => "/home",
      addWorktree: async () => ({ rejected: "failed" }),
      run: async () => {
        throw new Error("spawn failed");
      },
      kill: async (address) => {
        killed.push(address);
      },
    };
    const { documents, current } = setup();
    await expect(
      createTerminal(
        documents,
        launcher,
        SHELL,
        create(1, {
          placement: { kind: "space" },
          run: { kind: "shell" },
          worktree: null,
        }),
      ),
    ).rejects.toThrow("spawn failed");
    expect(killed).toEqual([]);
    expect(current()).toEqual({ version: 1, value: seed });
  });

  test("core 写文档直接出错：收回刚开的终端，错误照常抛给调用方，布局不变", async () => {
    const { launcher, kills } = fakeLauncher();
    const { documents, current } = setup();
    const broken: CoreDocuments = {
      read: documents.read,
      write: async () => {
        throw new Error("core went away");
      },
    };
    await expect(
      createTerminal(
        broken,
        launcher,
        SHELL,
        create(1, {
          placement: { kind: "space", name: "新的" },
          run: { kind: "shell" },
          worktree: null,
        }),
      ),
    ).rejects.toThrow("core went away");
    expect(kills).toEqual(["t101"]);
    expect(current()).toEqual({ version: 1, value: seed });
  });

  test("版本过期、目标不在、工作树被拒时不开终端；同一个 id 重发不再开第二个", async () => {
    const { launcher, runs } = fakeLauncher((worktree) =>
      worktree === "/repo" ? "/repo" : undefined,
    );
    const { documents, document } = setup();
    const tab = { placement: { kind: "tab", spaceId: "sp-a" }, run: { kind: "shell" } } as const;

    expect(
      await createTerminal(documents, launcher, SHELL, create(0, { ...tab, worktree: "/repo" })),
    ).toMatchObject({
      kind: "conflict",
      snapshot: { version: 1 },
    });
    expect(
      await createTerminal(
        documents,
        launcher,
        SHELL,
        create(1, { ...tab, placement: { kind: "tab", spaceId: "gone" }, worktree: "/repo" }),
      ),
    ).toMatchObject({ kind: "settled", obsolete: true });
    expect(
      await createTerminal(
        documents,
        launcher,
        SHELL,
        create(1, {
          placement: {
            kind: "split",
            spaceId: "sp-a",
            tabId: "tb-1",
            paneId: "gone",
            direction: "right",
          },
          run: { kind: "shell" },
          worktree: "/repo",
        }),
      ),
    ).toMatchObject({ kind: "settled", obsolete: true });
    expect(
      await createTerminal(
        documents,
        launcher,
        SHELL,
        create(1, { ...tab, worktree: "/elsewhere" }),
      ),
    ).toEqual({
      kind: "rejected",
      reason: "worktree",
    });
    expect(runs).toEqual([]);
    expect(document()).toMatchObject({ version: 1 });

    const once = create(1, { ...tab, worktree: "/repo" });
    await createTerminal(documents, launcher, SHELL, once);
    expect(await createTerminal(documents, launcher, SHELL, { ...once, version: 2 })).toMatchObject(
      {
        kind: "settled",
        obsolete: false,
        snapshot: { version: 2 },
      },
    );
    expect(runs).toHaveLength(1);
  });
});

test("工作树标识只认 Space 所在仓库的工作树；没有仓库的 Space 只接受 null（主目录）", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hb-worktree-")));
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: root,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { env, cwd, stdio: "pipe" });
  const repo = join(root, "sigo");
  const linked = join(root, "sigo.worktrees", "feat");
  const other = join(root, "other");
  const plain = join(root, "plain");
  git(root, "init", "-q", "-b", "main", repo);
  git(repo, "commit", "-q", "--allow-empty", "-m", "first");
  git(repo, "worktree", "add", "-q", "-b", "feat", linked);
  git(root, "init", "-q", "-b", "main", other);
  git(other, "commit", "-q", "--allow-empty", "-m", "first");
  mkdirSync(plain);
  const projector = new RepositoryProjector();
  const cwds = new Map([
    ["t1", repo],
    ["t2", plain],
  ]);
  const space = (id: string, terminal: string) => ({
    id,
    tabs: [
      {
        id: `tb-${id}`,
        root: {
          id: `tb-${id}`,
          type: "row",
          children: [{ id: `p-${id}`, type: "block", content: { terminal } }],
        },
      },
    ],
  });
  const runs: string[] = [];
  const core = {
    run: async ({ cwd }: { cwd: string | null }) => {
      runs.push(cwd ?? "");
      return "t9";
    },
    terminal: async () => undefined,
    kill: async () => {},
  };
  try {
    const launcher = coreTerminalLauncher(
      core,
      { projectorFor: () => projector, cwds: () => cwds },
      "core",
      AbortSignal.timeout(10_000),
      "/home/u",
    );
    const inRepo = space("sp-repo", "t1");
    const noRepo = space("sp-plain", "t2");
    expect(await launcher.cwd(inRepo, repo)).toBe(repo);
    expect(await launcher.cwd(inRepo, linked)).toBe(linked);
    // 别的仓库的工作树、任意目录、带 .. 的路径、不给标识：都不属于这个 Space。
    expect(await launcher.cwd(inRepo, other)).toBeUndefined();
    expect(await launcher.cwd(inRepo, "/etc")).toBeUndefined();
    expect(await launcher.cwd(inRepo, `${linked}/../../other`)).toBeUndefined();
    expect(await launcher.cwd(inRepo, null)).toBeUndefined();
    expect(await launcher.cwd(noRepo, null)).toBe("/home/u");
    expect(await launcher.cwd(noRepo, repo)).toBeUndefined();
    expect(await launcher.cwd(undefined, null)).toBe("/home/u");

    // 经 createTerminal：标识被拒时整条请求被拒，不开终端。
    const documents: CoreDocuments = {
      read: async () => ({ version: 1, value: { spaces: [inRepo] } }),
      write: async () => {
        throw new Error("must not write");
      },
    };
    const edit = create(1, {
      placement: { kind: "tab", spaceId: "sp-repo" },
      run: { kind: "shell" },
      worktree: other,
    });
    expect(await createTerminal(documents, launcher, SHELL, edit)).toEqual({
      kind: "rejected",
      reason: "worktree",
    });
    expect(runs).toEqual([]);
  } finally {
    projector.close();
    rmSync(root, { recursive: true, force: true });
  }
});
