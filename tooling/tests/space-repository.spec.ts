import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Locator } from "@playwright/test";

import { evidenceDir, layoutRpc } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

// F5a（SIGO-107）：环境服务（Companion）按 Space 的首个终端 cwd 推出所在仓库和检出，本机工作台的 Space 行显示
// 该检出的分支和 ↓N（SIGO-198：不再显示 worktree 数，磁盘上没有 Space 的工作树不画子行）。桌面与本机浏览器连同一个
// Companion API（ADR-0014），这里打本机工作台。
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

test("Space 行显示所在检出的分支和 ↓N，切分支、cwd 变化后更新，非 git 目录只显示名字", async ({
  page,
}) => {
  test.skip(!hc, "需要隔离测试用的 hc（SIGO_TEST_HC）。");
  test.setTimeout(120_000);
  const root = realpathSync(mkdtempSync("/tmp/sigo-space-repo-"));
  const socket = join(root, "hc.sock");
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
  let local: LocalEnvironment | undefined;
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
    const autoShell = run("auto-name", plain);
    await writeSpaces(socket, [
      space("sp-sigo", "sigo", inRepo),
      space("sp-misc", "misc", inPlain),
      // 空名称的 Space：展示名跟着首终端的实际位置走，不固定在创建时的目录。
      space("sp-auto", "", autoShell),
    ]);

    local = await startLocalEnvironment({ root, coreSocket: socket, env });
    await local.signIn(page);
    await page.goto(local.href);
    const sidebar = page.getByRole("complementary", { name: "Sidebar" });
    const evidence = evidenceDir("SIGO-107");

    // 仓库 Space：所在检出的分支、落后 2；磁盘上的工作树没有 Space，侧栏只有这两个 Space。
    const sigo = row(sidebar, "sigo");
    await expect(sigo.locator('[data-slot="space-branch"]')).toHaveText("main", {
      timeout: 20_000,
    });
    await expect(sigo.locator('[data-slot="space-behind"]')).toHaveText("↓2");
    await expect(sigo.locator('[data-slot="space-behind"]')).toHaveAttribute(
      "title",
      "Behind remote",
    );
    await expect(sidebar.locator('[data-slot="space-row"]')).toHaveCount(3);
    await expect(sidebar.locator('[data-slot="worktree-row"]')).toHaveCount(0);
    // 空名称 Space 先用首终端所在目录命名。
    const auto = sidebar.locator('[data-slot="space-row"][data-space-id="sp-auto"]');
    await expect(auto).toContainText("plain");
    // 非 git 目录的 Space：只有名字，不报错。
    const misc = row(sidebar, "misc");
    await expect(misc).toBeVisible();
    await expect(misc.locator('[data-slot="space-branch"]')).toHaveCount(0);
    await expect(misc.locator('[data-slot="space-behind"]')).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await page.screenshot({ path: join(evidence, "local-space-repository.png") });

    // 主工作树切到没有上游的分支：分支跟着变，↓N 消失。
    git(repo, "switch", "-q", "-c", "topic");
    await expect(sigo.locator('[data-slot="space-branch"]')).toHaveText("topic", {
      timeout: 15_000,
    });
    await expect(sigo.locator('[data-slot="space-behind"]')).toHaveCount(0);

    // 终端换目录到 berth：misc 行显示 berth 的分支，只有一个工作树时不写数量。
    core("send", inPlain, `cd ${berth}`);
    await expect(misc.locator('[data-slot="space-branch"]')).toHaveText("develop", {
      timeout: 15_000,
    });
    // 空名称的选择跟随首终端：从 plain 换到 Git 检出后，名称从 plain 变成 berth。
    core("send", autoShell, `cd ${berth}`);
    await expect(auto).toContainText("berth", { timeout: 15_000 });
    await expect(auto.locator('[data-slot="space-branch"]')).toHaveText("develop", {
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
    await expect(misc.locator('[data-slot="space-behind"]')).toHaveText("↓1", {
      timeout: 15_000,
    });
    await page.screenshot({ path: join(evidence, "local-space-repository-updated.png") });
    console.log("本机工作台 Space 仓库投影", { repo, berth, plain });
  } finally {
    try {
      await local?.dispose();
    } finally {
      try {
        if (started) core("server", "stop");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});
