// 新建终端（ADR-0008，SIGO-111）的布局 server：create-terminal 先开终端再写布局，写布局失败时收回刚开的终端；
// 工作树标识只认 Space 所在仓库投影里的工作树。设了 SIGO_TEST_HC 时连隔离的真实 core（临时 HOME/XDG、显式
// HC_SOCKET），核对新终端的 cwd、进程和 labels，以及登录 shell 的 PATH；否则用协议夹具的同一份文档语义。
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, join } from "node:path";

import { expect, test } from "@playwright/test";

import { coreTerminalLauncher } from "../../apps/companion/src/http.ts";
import { CoreSessions, RepositoryProjector } from "../../contexts/environment/src/server.ts";
import type { LayoutEdit, LayoutIntent } from "../../contexts/layout/src/contract.ts";
import { layoutEditSchema, layoutIds } from "../../contexts/layout/src/contract.ts";
import {
  createTerminal,
  type CoreDocuments,
  type TerminalLauncher,
} from "../../contexts/layout/src/server.ts";
import { layoutRpc, startCore } from "./core-fixture.ts";

const hc = process.env.SIGO_TEST_HC;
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

function coreDocuments(socketPath: string, beforeWrite?: () => Promise<void>): CoreDocuments {
  return {
    read: async () => (await layoutRpc(socketPath, "doc.get")).result,
    write: async (_name, version, value) => {
      await beforeWrite?.();
      const reply = await layoutRpc(socketPath, "doc.set", { version, value });
      if (reply.error?.data?.kind === "conflict") return { kind: "conflict" };
      return { kind: "result", value: reply.result };
    },
  };
}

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
  const runs: { argv: string[]; cwd: string; labels: Record<string, string> }[] = [];
  const kills: string[] = [];
  const launcher: TerminalLauncher = {
    cwd: async (_space, worktree) => cwd(worktree),
    addWorktree: async () => ({ rejected: "failed" }),
    run: async (request) => {
      runs.push(request);
      return `t${100 + runs.length}`;
    },
    kill: async (address) => {
      kills.push(address);
    },
  };
  return { launcher, runs, kills };
}

test.describe("create-terminal 接 core 文档", () => {
  let root: string;
  let core: Awaited<ReturnType<typeof startCore>>;
  const document = async () => (await layoutRpc(core.socketPath, "doc.get")).result;

  test.beforeEach(async () => {
    root = mkdtempSync("/tmp/hb-create-");
    core = await startCore(join(root, basename(root)), "create-probe");
    expect(
      (await layoutRpc(core.socketPath, "doc.set", { version: 0, value: seed })).result,
    ).toEqual({ version: 1 });
  });

  test.afterEach(async () => {
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("新标签：登录 shell 包住命令，labels 带 Space 和任务名，标签名和窗格标题是任务名", async () => {
    const { launcher, runs, kills } = fakeLauncher();
    const edit = create(1, {
      placement: { kind: "tab", spaceId: "sp-a" },
      run: { kind: "command", command: "claude --model opus" },
      worktree: "/repo",
      name: "SIGO-23 实现",
    });
    const result = await createTerminal(coreDocuments(core.socketPath), launcher, SHELL, edit);
    expect(result).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 2 } });
    expect(runs).toEqual([
      {
        argv: ["/bin/zsh", "-l", "-c", "claude --model opus"],
        cwd: "/work",
        labels: { "sigo.space": "sp-a", "sigo.name": "SIGO-23 实现" },
      },
    ]);
    expect(kills).toEqual([]);
    const { tabId, paneId } = layoutIds(edit.intent);
    const { value } = await document();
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
    await createTerminal(coreDocuments(core.socketPath), launcher, SHELL, right);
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
    await createTerminal(coreDocuments(core.socketPath), launcher, SHELL, down);
    expect(runs.map(({ argv }) => argv)).toEqual([
      ["/bin/zsh", "-l"],
      ["/bin/zsh", "-l", "-c", "codex"],
    ]);
    const { value } = await document();
    const root = value.spaces[0].tabs[0].root;
    expect(root.children[0]).toMatchObject({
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
    const edit = create(1, {
      placement: { kind: "space", name: "排查" },
      run: { kind: "shell" },
      worktree: null,
    });
    await createTerminal(coreDocuments(core.socketPath), launcher, SHELL, edit);
    const { spaceId, paneId } = layoutIds(edit.intent);
    expect(runs).toEqual([
      { argv: ["/bin/zsh", "-l"], cwd: "/home", labels: { "sigo.space": spaceId } },
    ]);
    const { value } = await document();
    expect(value.spaces[1]).toMatchObject({
      id: spaceId,
      name: "排查",
      tabs: [{ root: { children: [{ id: paneId, content: { terminal: "t101" } }] } }],
    });
  });

  test("写布局冲突按最新文档重新放置；目标被删或写失败时 kill 刚开的终端，布局不变", async () => {
    // 读完、开好终端之后，别的设备抢先改了 Space 名：放置目标还在，按最新文档重新放置，终端保留。
    const { launcher, runs, kills } = fakeLauncher();
    const renamed = { ...seed, spaces: [{ ...seed.spaces[0], name: "别的设备改了名" }] };
    let raced = false;
    const racing = (value: object) =>
      coreDocuments(core.socketPath, async () => {
        if (raced) return;
        raced = true;
        const { version } = (await layoutRpc(core.socketPath, "doc.get")).result;
        expect((await layoutRpc(core.socketPath, "doc.set", { version, value })).result).toEqual({
          version: version + 1,
        });
      });
    const rebased = await createTerminal(
      racing(renamed),
      launcher,
      SHELL,
      create(1, {
        placement: { kind: "tab", spaceId: "sp-a" },
        run: { kind: "shell" },
        worktree: null,
      }),
    );
    expect(rebased).toMatchObject({ kind: "settled", obsolete: false, snapshot: { version: 3 } });
    expect(kills).toEqual([]);
    const placed = await document();
    expect(placed.version).toBe(3);
    expect(placed.value.spaces[0].name).toBe("别的设备改了名");
    expect(JSON.stringify(placed.value)).toContain('"terminal":"t101"');

    // 别的设备抢先删掉了放置目标所在的 Space：收回刚开的终端，按过期回复，布局是别人写的那份。
    raced = false;
    const removed = { ...seed, spaces: [] };
    const obsolete = await createTerminal(
      racing(removed),
      launcher,
      SHELL,
      create(3, {
        placement: { kind: "tab", spaceId: "sp-a" },
        run: { kind: "shell" },
        worktree: null,
      }),
    );
    expect(obsolete).toMatchObject({ kind: "settled", obsolete: true, snapshot: { version: 4 } });
    expect(runs).toHaveLength(2);
    expect(kills).toEqual(["t102"]);
    expect(await document()).toEqual({ version: 4, value: removed });
    const other = removed;

    // core 写文档直接出错：同样收回终端，错误照常抛给调用方，布局不变。
    const broken: CoreDocuments = {
      read: coreDocuments(core.socketPath).read,
      write: async () => {
        throw new Error("core went away");
      },
    };
    await expect(
      createTerminal(
        broken,
        launcher,
        SHELL,
        create(4, {
          placement: { kind: "space", name: "新的" },
          run: { kind: "shell" },
          worktree: null,
        }),
      ),
    ).rejects.toThrow("core went away");
    expect(kills).toEqual(["t102", "t103"]);
    expect(await document()).toEqual({ version: 4, value: other });
  });

  test("版本过期、目标不在、工作树被拒时不开终端；同一个 id 重发不再开第二个", async () => {
    const { launcher, runs } = fakeLauncher((worktree) =>
      worktree === "/repo" ? "/repo" : undefined,
    );
    const documents = coreDocuments(core.socketPath);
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
    expect(await document()).toMatchObject({ version: 1 });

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
  const root = realpathSync(mkdtempSync("/tmp/hb-worktree-"));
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
    kill: async () => {},
  };
  try {
    const launcher = coreTerminalLauncher(
      core,
      { projector, cwds: () => cwds },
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

test("真实 core：新终端的 cwd、进程和 labels 落在 core 里，命令跑在登录 shell 的 PATH 下；写布局失败的终端被收回", async () => {
  test.skip(!hc, "需要隔离测试用的 hc（SIGO_TEST_HC）。");
  const root = realpathSync(mkdtempSync("/tmp/hb-create-hc-"));
  const home = join(root, basename(root));
  const core = await startCore(home, "create-probe");
  const hcEnv = {
    PATH: process.env.PATH,
    HOME: home,
    HC_SESSION: basename(home),
    HC_SOCKET: core.socketPath,
    XDG_RUNTIME_DIR: home,
    XDG_CONFIG_HOME: home,
    XDG_STATE_HOME: home,
    XDG_DATA_HOME: home,
    XDG_CACHE_HOME: home,
  };
  const run = (...args: string[]) =>
    execFileSync(hc!, args, { env: hcEnv, cwd: home, encoding: "utf8", timeout: 10_000 });
  try {
    expect(
      (await layoutRpc(core.socketPath, "doc.set", { version: 0, value: seed })).result,
    ).toEqual({ version: 1 });
    const [session] = await new CoreSessions([core.socketPath]).list(AbortSignal.timeout(10_000));
    if (!session) throw new Error("core unavailable");
    const shell = userInfo().shell || "/bin/sh";
    const launcher = coreTerminalLauncher(
      session,
      undefined,
      session.coreId,
      AbortSignal.timeout(20_000),
      home,
    );
    const out = join(home, "path.txt");
    const edit = create(1, {
      placement: { kind: "tab", spaceId: "sp-a" },
      run: { kind: "command", command: `printf %s "$PATH" > ${out}; sleep 30` },
      worktree: null,
      name: "SIGO-23 实现",
    });
    const result = await createTerminal(
      session.documents(AbortSignal.timeout(10_000)),
      launcher,
      shell,
      edit,
    );
    expect(result).toMatchObject({ kind: "settled", obsolete: false });
    const { value } = await layoutRpc(core.socketPath, "doc.get").then(({ result }) => result);
    const address = value.spaces[0].tabs[1].root.children[0].content.terminal as string;

    const facts = JSON.parse(run("get", address, "--json"));
    expect(facts).toMatchObject({
      state: "live",
      cwd: home,
      argv: [shell, "-l", "-c", `printf %s "$PATH" > ${out}; sleep 30`],
      labels: { "sigo.space": "sp-a", "sigo.name": "SIGO-23 实现" },
    });
    expect(facts.pid).toBeGreaterThan(0);
    // 进程真实存在，且是登录 shell（或它 exec 成的命令）。
    expect(() => process.kill(facts.pid, 0)).not.toThrow();

    // 期望 PATH 来自独立来源：用同一份环境直接跑一次登录 shell。
    await expect
      .poll(() => (existsSync(out) ? readFileSync(out, "utf8") : ""), { timeout: 10_000 })
      .not.toBe("");
    const expected = execFileSync(shell, ["-l", "-c", 'printf %s "$PATH"'], {
      env: hcEnv,
      cwd: home,
      encoding: "utf8",
    });
    expect(readFileSync(out, "utf8")).toBe(expected);
    console.log("真实 core 新建终端", {
      address,
      pid: facts.pid,
      cwd: facts.cwd,
      labels: facts.labels,
    });

    // 写布局失败：刚开的终端被 kill 并移出目录，布局版本不变。
    const before = JSON.parse(run("ls", "--all", "--json")).terminals.map(
      ({ address }: { address: string }) => address,
    );
    const documents = session.documents(AbortSignal.timeout(10_000));
    const failing: CoreDocuments = {
      read: documents.read,
      write: async () => {
        throw new Error("layout write failed");
      },
    };
    await expect(
      createTerminal(
        failing,
        launcher,
        shell,
        create(2, {
          placement: { kind: "tab", spaceId: "sp-a" },
          run: { kind: "command", command: "sleep 30" },
          worktree: null,
        }),
      ),
    ).rejects.toThrow("layout write failed");
    const after = JSON.parse(run("ls", "--all", "--json")).terminals.map(
      ({ address }: { address: string }) => address,
    );
    expect(after).toEqual(before);
    expect((await layoutRpc(core.socketPath, "doc.get")).result.version).toBe(2);
  } finally {
    await core.stop();
    rmSync(root, { recursive: true, force: true });
  }
});
