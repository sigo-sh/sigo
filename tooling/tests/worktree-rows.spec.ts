import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { _electron, expect, test, type Locator, type Page } from "@playwright/test";

import { layoutRpc } from "./core-fixture.ts";
import { skipOnboarding } from "./desktop-fixture.ts";

// F5b（SIGO-109）：当前 Space 下的 worktree 子行（目录名、分支、状态点）和窗格副标题的 worktree。
// 期望值来自独立来源：测试自己用 git 造主工作树、链接工作树和分离 HEAD 工作树，状态由探针按 OSC 7501 上报，
// 布局直接写进 core 的 herdr-app 文档；隔离真实 core（临时 HOME/XDG、显式 socket），结束时停掉。

const hc = process.env.SIGO_TEST_HC;

const PROBE = String.raw`
import sys
def report(fields): print('\x1b]7501;' + fields + '\x1b\\', end='', flush=True)
for line in sys.stdin:
    command = line.strip()
    if command == 'a': report('state=blocked:app=claude:kind=question')
    elif command == 'w': report('state=working')
    elif command == 'b': report('state=blocked:kind=question')
    elif command == 'q': sys.exit(0)
`;

function isolatedCore(root: string, socket: string) {
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: root,
    HC_SOCKET: socket,
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
  };
  const core = (...args: string[]) =>
    execFileSync(hc!, args, { env, cwd: root, encoding: "utf8", timeout: 15_000 });
  const gitEnv = {
    ...env,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { env: gitEnv, cwd, encoding: "utf8", stdio: "pipe" });
  writeFileSync(join(root, "probe.py"), PROBE);
  return {
    git,
    core,
    start() {
      core("server", "start");
    },
    /** 在指定 cwd 起一个探针终端。 */
    run(name: string, cwd: string) {
      return (
        JSON.parse(
          core(
            "run",
            "--bg",
            "--no-parent",
            "--no-notify",
            "--json",
            "--name",
            name,
            "--cwd",
            cwd,
            "python3",
            "-u",
            join(root, "probe.py"),
          ),
        ) as { address: string }
      ).address;
    },
    report(address: string, command: string) {
      core("keys", address, command, "enter");
    },
    stop() {
      core("server", "stop");
    },
  };
}

function space(id: string, name: string, terminals: string[]) {
  return {
    id,
    name,
    folder: "",
    tabs: [
      {
        id: `tb-${id}`,
        name: "Main",
        root: {
          type: "row",
          id: `tb-${id}`,
          children: terminals.map((terminal, index) => ({
            id: `p-${id}-${index}`,
            type: "block",
            content: { terminal },
          })),
        },
      },
    ],
  };
}

async function writeSpaces(socketPath: string, spaces: object[]) {
  const { version } = (await layoutRpc(socketPath, "doc.get")).result as { version: number };
  const reply = await layoutRpc(socketPath, "doc.set", { version, value: { spaces } });
  expect(reply.result).toEqual({ version: version + 1 });
}

const row = (sidebar: Locator, name: string) =>
  sidebar.locator('[data-slot="space-row"]').filter({ hasText: name });

const pane = (page: Page, title: string) =>
  page.locator('[data-slot="pane-frame"]').filter({
    has: page.locator('[data-slot="pane-title"]', { hasText: new RegExp(`^${title}$`) }),
  });

test("桌面：只有当前 Space 展开 worktree 子行，状态点取最高 agent 状态，窗格副标题带 worktree", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(120_000);
  const root = realpathSync(mkdtempSync("/tmp/sigo-worktree-rows-"));
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const socket = join(root, "herdr-core", "default.sock");
  const core = isolatedCore(root, socket);
  let started = false;
  let app: Awaited<ReturnType<typeof _electron.launch>> | undefined;
  try {
    // 仓库 sigo：主工作树、两个链接工作树、一个分离 HEAD 工作树；另一个非 git 目录给 misc Space。
    const repo = join(root, "sigo");
    core.git(root, "init", "-q", "-b", "main", repo);
    core.git(repo, "commit", "-q", "--allow-empty", "-m", "first");
    core.git(repo, "worktree", "add", "-q", "-b", "feat/a", join(root, "sigo-a"));
    core.git(repo, "worktree", "add", "-q", "-b", "feat/b", join(root, "sigo-b"));
    core.git(repo, "worktree", "add", "-q", "--detach", join(root, "sigo-detached"));
    const detachedHead = core.git(repo, "rev-parse", "--short=7", "HEAD").trim();
    const plain = join(root, "plain");
    mkdirSync(plain);

    core.start();
    started = true;
    const ask = core.run("ask", join(root, "sigo-a"));
    const work = core.run("work", join(root, "sigo-b"));
    const plainTerminal = core.run("plain", plain);
    core.report(ask, "a");
    core.report(work, "w");
    await writeSpaces(socket, [
      space("sp-sigo", "sigo", [ask, work]),
      space("sp-work", "work", [ask]),
      space("sp-misc", "misc", [plainTerminal]),
    ]);
    // 主区显示第一个 Space（sigo）；把它当成当前 Space，其它 Space 不展开子行。
    skipOnboarding(root);

    app = await _electron.launch({
      executablePath: execFileSync(process.execPath, ["-p", 'require("electron")'], {
        cwd: new URL("../../apps/desktop/", import.meta.url).pathname,
        encoding: "utf8",
      }).trim(),
      args: [
        new URL("../../apps/desktop/", import.meta.url).pathname,
        `--user-data-dir=${join(root, "desktop")}`,
      ],
      env: {
        ...coreGitEnv(root),
        SIGO_STATE_DIR: join(root, "state"),
        SIGO_RELAY_ORIGIN: "https://127.0.0.1:1",
        NODE_USE_ENV_PROXY: "1",
        HTTP_PROXY: "http://127.0.0.1:1",
      },
      timeout: 10_000,
    });
    const page = await app.firstWindow({ timeout: 10_000 });
    const sidebar = page.getByRole("complementary", { name: "侧栏" });
    const evidence = process.env.SIGO_EVIDENCE_DIR ?? root;

    // 当前 Space 行只写分支，数量让给子行；三个子行按 git worktree list 的顺序，主工作树不重复列。
    const sigo = row(sidebar, "sigo");
    await expect(sigo.locator('[data-slot="space-branch"]')).toHaveText("main", {
      timeout: 20_000,
    });
    // 非当前 Space 保留数量，不展开子行。
    await expect(row(sidebar, "work").locator('[data-slot="space-branch"]')).toHaveText(
      "main · 4 个 worktree",
    );
    const worktrees = sidebar.locator('[data-slot="worktree-row"]');
    await expect(worktrees).toHaveCount(3);
    const featA = worktrees.filter({ hasText: "sigo-a" });
    const featB = worktrees.filter({ hasText: "sigo-b" });
    const detached = worktrees.filter({ hasText: "sigo-detached" });
    await expect(featA.locator('[data-slot="worktree-name"]')).toHaveText("sigo-a");
    await expect(featA.locator('[data-slot="worktree-branch"]')).toHaveText("feat/a");
    await expect(featB.locator('[data-slot="worktree-branch"]')).toHaveText("feat/b");
    // 分离 HEAD 用 7 位短提交号代替分支名。
    await expect(detached.locator('[data-slot="worktree-branch"]')).toHaveText(detachedHead);

    // 状态点：sigo-a 的终端 blocked（带 app）→ 等你处理；sigo-b 的终端 working → 进行中；
    // 分离 HEAD 工作树里没有终端 → 不显示点。
    await expect(featA.locator('[data-slot="status-dot"]')).toHaveAttribute(
      "data-tone",
      "attention",
      {
        timeout: 15_000,
      },
    );
    await expect(featB.locator('[data-slot="status-dot"]')).toHaveAttribute("data-tone", "active");
    await expect(detached.locator('[data-slot="status-dot"]')).toHaveCount(0);

    // 窗格副标题：agent · worktree；没上报 app 的终端只写 worktree。
    await expect(pane(page, "ask").locator('[data-slot="pane-subtitle"]')).toHaveText(
      "claude · sigo-a",
    );
    await expect(pane(page, "work").locator('[data-slot="pane-subtitle"]')).toHaveText("sigo-b");
    await page.screenshot({ path: join(evidence, "desktop-worktree-rows.png") });

    // sigo-a 转为进行中：它的点跟着变；core 不保留后续上报省略的 app，副标题只剩 worktree。
    core.report(ask, "w");
    await expect(featA.locator('[data-slot="status-dot"]')).toHaveAttribute("data-tone", "active", {
      timeout: 15_000,
    });
    await expect(pane(page, "ask").locator('[data-slot="pane-subtitle"]')).toHaveText("sigo-a");

    // sigo-b 进入等你处理：它的点也变色。
    core.report(work, "b");
    await expect(featB.locator('[data-slot="status-dot"]')).toHaveAttribute(
      "data-tone",
      "attention",
      {
        timeout: 15_000,
      },
    );

    // 切到 misc（非 git）：sigo 不再是当前 Space，子行收起并按画板写回「N 个 worktree」。
    await row(sidebar, "misc").click();
    await expect(worktrees).toHaveCount(0, { timeout: 15_000 });
    await expect(sigo.locator('[data-slot="space-branch"]')).toHaveText("main · 4 个 worktree");
    // 切回 sigo：子行重新展开。
    await sigo.click();
    await expect(worktrees).toHaveCount(3, { timeout: 15_000 });
    await expect(
      worktrees.filter({ hasText: "sigo-a" }).locator('[data-slot="status-dot"]'),
    ).toHaveAttribute("data-tone", "active");
    await page.screenshot({ path: join(evidence, "desktop-worktree-rows-updated.png") });
    console.log("桌面 worktree 子行", { ask, work, detachedHead });
  } finally {
    try {
      await app?.close();
    } finally {
      try {
        if (started) core.stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});

/** 桌面 Electron 的隔离环境变量（与其它桌面 spec 一致）。 */
function coreGitEnv(root: string) {
  return {
    HOME: root,
    PATH: process.env.PATH ?? "",
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
  };
}
