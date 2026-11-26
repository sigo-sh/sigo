import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";

import { _electron, expect, test, type Locator } from "@playwright/test";

import { layoutRpc } from "./core-fixture.ts";
import { skipOnboarding } from "./desktop-fixture.ts";

// F5a（SIGO-107）：桌面主进程按终端 cwd 推出 Space 所在仓库，Space 行显示分支、「N 个 worktree」和 ↓N。
// 期望值来自独立来源：测试自己用 git 造仓库、工作树和上游提交，直接写 core 的布局文档，不经 UI。
// 隔离真实 core（临时 HOME/XDG、显式 socket），结束时停掉。

const hc = process.env.SIGO_TEST_HC;

function shell(root: string) {
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: root,
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { env, cwd, encoding: "utf8", stdio: "pipe" });
  return { env, git };
}

function space(id: string, name: string, terminal: string) {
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
          children: [{ id: `p-${id}`, type: "block", content: { terminal } }],
        },
      },
    ],
  };
}

async function writeSpaces(socketPath: string, spaces: object[]) {
  const current = await layoutRpc(socketPath, "doc.get");
  const { version } = current.result as { version: number };
  const reply = await layoutRpc(socketPath, "doc.set", { version, value: { spaces } });
  expect(reply.result).toEqual({ version: version + 1 });
}

const row = (sidebar: Locator, name: string) =>
  sidebar.locator('[data-slot="space-row"]').filter({ hasText: name });

test("桌面：Space 行显示分支、worktree 数和 ↓N，切分支、cwd 变化后更新，非 git 目录只显示名字", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(120_000);
  const root = realpathSync(mkdtempSync("/tmp/sigo-space-repo-"));
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const socket = join(root, "herdr-core", "default.sock");
  const { env, git } = shell(root);
  const core = (...args: string[]) =>
    execFileSync(hc!, args, {
      env: { ...env, HC_SOCKET: socket },
      cwd: root,
      encoding: "utf8",
      timeout: 15_000,
    });

  // 仓库 sigo：跟踪 origin/main，另有一个工作树；上游多了 2 个提交并已 fetch。
  const origin = join(root, "origin.git");
  const repo = join(root, "sigo");
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  git(root, "clone", "-q", origin, repo);
  git(repo, "commit", "-q", "--allow-empty", "-m", "first");
  git(repo, "push", "-q", "-u", "origin", "main");
  git(repo, "worktree", "add", "-q", "-b", "feat/x", join(root, "sigo-feat"));
  const other = join(root, "other");
  git(root, "clone", "-q", origin, other);
  git(other, "commit", "-q", "--allow-empty", "-m", "second");
  git(other, "commit", "-q", "--allow-empty", "-m", "third");
  git(other, "push", "-q", "origin", "main");
  git(repo, "fetch", "-q", "origin");
  // 第二个仓库 berth：只有一个工作树，没有上游。
  const berth = join(root, "berth");
  git(root, "init", "-q", "-b", "develop", berth);
  git(berth, "commit", "-q", "--allow-empty", "-m", "only");
  const plain = join(root, "plain");
  mkdirSync(plain);

  let started = false;
  let app: Awaited<ReturnType<typeof _electron.launch>> | undefined;
  try {
    core("server", "start");
    started = true;
    const run = (name: string, cwd: string) =>
      (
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
            "/bin/sh",
          ),
        ) as { address: string }
      ).address;
    const inRepo = run("in-repo", repo);
    const inPlain = run("in-plain", plain);
    await writeSpaces(socket, [
      space("sp-sigo", "sigo", inRepo),
      space("sp-misc", "misc", inPlain),
    ]);

    // 只验工作台：首次启动引导记为已走完（引导由 desktop-core-lost.spec 验）。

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
        ...env,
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

    // 仓库 Space：主工作树分支、2 个 worktree、落后 2。
    const sigo = row(sidebar, "sigo");
    await expect(sigo.locator('[data-slot="space-branch"]')).toHaveText("main · 2 个 worktree", {
      timeout: 20_000,
    });
    await expect(sigo.locator('[data-slot="space-behind"]')).toHaveText("↓2");
    await expect(sigo.locator('[data-slot="space-behind"]')).toHaveAttribute("title", "落后远端");
    // 非 git 目录的 Space：只有名字，不报错。
    const misc = row(sidebar, "misc");
    await expect(misc).toBeVisible();
    await expect(misc.locator('[data-slot="space-branch"]')).toHaveCount(0);
    await expect(misc.locator('[data-slot="space-behind"]')).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await page.screenshot({ path: join(evidence, "desktop-space-repository.png") });

    // 主工作树切到没有上游的分支：分支跟着变，↓N 消失。
    git(repo, "switch", "-q", "-c", "topic");
    await expect(sigo.locator('[data-slot="space-branch"]')).toHaveText("topic · 2 个 worktree", {
      timeout: 15_000,
    });
    await expect(sigo.locator('[data-slot="space-behind"]')).toHaveCount(0);

    // 终端换目录到 berth：misc 行显示 berth 的分支，只有一个工作树时不写数量。
    core("send", inPlain, `cd ${berth}`);
    await expect(misc.locator('[data-slot="space-branch"]')).toHaveText("develop", {
      timeout: 15_000,
    });

    // berth 新提交并有了上游、落后 1：misc 行出现 ↓1。
    const berthOrigin = join(root, "berth.git");
    git(root, "clone", "-q", "--bare", berth, berthOrigin);
    git(berth, "remote", "add", "origin", berthOrigin);
    git(berth, "fetch", "-q", "origin");
    git(berth, "branch", "-q", "-u", "origin/develop");
    const berthOther = join(root, "berth-other");
    git(root, "clone", "-q", berthOrigin, berthOther);
    git(berthOther, "commit", "-q", "--allow-empty", "-m", "upstream");
    git(berthOther, "push", "-q", "origin", "develop");
    git(berth, "fetch", "-q", "origin");
    await expect(misc.locator('[data-slot="space-behind"]')).toHaveText("↓1", { timeout: 15_000 });
    await page.screenshot({ path: join(evidence, "desktop-space-repository-updated.png") });
    console.log("桌面 Space 仓库投影", { repo, berth, plain });
  } finally {
    try {
      await app?.close();
    } finally {
      try {
        if (started) core("server", "stop");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});
