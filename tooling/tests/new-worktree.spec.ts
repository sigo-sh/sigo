import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { _electron, expect, test, type Locator, type Page } from "@playwright/test";

import { layoutRpc } from "./core-fixture.ts";
import { skipOnboarding } from "./desktop-fixture.ts";
import { nativeKey } from "./desktop-keyboard.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

// G5b（SIGO-113）：新建终端弹窗里「或 新建 worktree」。期望值来自独立来源：测试自己用 git 造仓库，
// 新建后用 git 和 `hc get` 核对目录、分支和新终端的 cwd；仓库里放 post-checkout 钩子，被执行就写哨兵文件。
// 桌面和 Web 共用弹窗组件，两端各验一次；都用隔离真实 core（临时 HOME/XDG、显式 socket），结束时停掉。

const hc = process.env.SIGO_TEST_HC;

test.setTimeout(150_000);

function isolatedCore(root: string) {
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const socket = join(root, "herdr-core", "default.sock");
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: root,
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
  };
  const core = (...args: string[]) =>
    execFileSync(hc!, args, {
      env: { ...env, HC_SOCKET: socket },
      cwd: root,
      encoding: "utf8",
      timeout: 15_000,
    });
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, {
      env: {
        ...env,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@example.com",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@example.com",
      },
      cwd,
      encoding: "utf8",
      stdio: "pipe",
    });
  return { socket, env, core, git };
}

/** 仓库 `<root>/sigo`（一个提交），装上被执行就写哨兵的 post-checkout 钩子；返回仓库、哨兵和 HEAD。 */
function repository(root: string, git: ReturnType<typeof isolatedCore>["git"]) {
  const repo = join(root, "sigo");
  git(root, "init", "-q", "-b", "main", repo);
  writeFileSync(join(repo, "README.md"), "sigo\n");
  git(repo, "add", "README.md");
  git(repo, "commit", "-q", "-m", "first");
  const sentinel = join(root, "hook-ran");
  const hook = join(repo, ".git", "hooks", "post-checkout");
  writeFileSync(hook, `#!/bin/sh\ntouch ${sentinel}\n`);
  chmodSync(hook, 0o755);
  return { repo, sentinel, head: git(repo, "rev-parse", "HEAD").trim() };
}

/** 一个 Space、一个标签，放着在仓库里开的登录 shell。 */
async function seedSpace(socket: string, terminal: string) {
  const reply = await layoutRpc(socket, "doc.set", {
    version: 0,
    value: {
      spaces: [
        {
          id: "sp-sigo",
          name: "sigo",
          folder: "",
          tabs: [
            {
              id: "tb-main",
              name: "Main",
              root: {
                type: "row",
                id: "tb-main",
                children: [{ id: "p-main", type: "block", content: { terminal } }],
              },
            },
          ],
        },
      ],
    },
  });
  expect(reply.result).toEqual({ version: 1 });
}

/** 布局里任务名为 name 的新标签放着的终端地址。 */
async function terminalOfTab(socket: string, name: string) {
  const { value } = (await layoutRpc(socket, "doc.get")).result;
  const tab = value.spaces[0].tabs.find((item: { name?: string }) => item.name === name);
  return tab?.root.children[0].content.terminal as string | undefined;
}

/** 在弹窗里填好「新建 worktree」：先确认链接写着画板文案，再填名字和分支。 */
async function fillNewWorktree(
  dialog: Locator,
  name: string,
  branch: string,
  from = "sigo（main）",
) {
  await expect(dialog).toContainText("或 新建 worktree，给这个任务单独一个分支");
  await dialog.getByRole("button", { name: "新建 worktree" }).click();
  const group = dialog.getByRole("group", { name: "新建 worktree" });
  await expect(group).toContainText(`从 ${from} 的 HEAD 新建`);
  await group.getByLabel("worktree 名字").fill(name);
  await group.getByLabel("分支").fill(branch);
  await dialog.getByRole("radio", { name: /shell/ }).click();
}

/** 新建后的核对：目录、分支、HEAD、新终端 cwd、钩子没跑。 */
async function verifyCreated(
  setup: ReturnType<typeof isolatedCore>,
  repo: ReturnType<typeof repository>,
  root: string,
  terminal: string,
  branch: string,
) {
  const target = join(root, "sigo.worktrees", "sigo-23");
  expect(existsSync(join(target, "README.md"))).toBe(true);
  expect(setup.git(target, "symbolic-ref", "--short", "HEAD").trim()).toBe(branch);
  expect(setup.git(target, "rev-parse", "HEAD").trim()).toBe(repo.head);
  const facts = JSON.parse(setup.core("get", terminal, "--json"));
  expect(facts).toMatchObject({ state: "live", cwd: target });
  expect(existsSync(repo.sentinel)).toBe(false);
  return { target, cwd: facts.cwd as string };
}

const worktreeRows = (scope: Page | Locator) => scope.locator('[data-slot="worktree-row"]');

test("桌面：新建终端时新建 worktree，终端开在新工作树里，侧栏随即出现子行，钩子不执行", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  const root = realpathSync(mkdtempSync("/tmp/sigo-new-wt-"));
  const setup = isolatedCore(root);
  const repo = repository(root, setup.git);
  let started = false;
  let app: Awaited<ReturnType<typeof _electron.launch>> | undefined;
  try {
    setup.core("server", "start");
    started = true;
    const shell = JSON.parse(
      setup.core("run", "--bg", "--no-parent", "--no-notify", "--json", "--cwd", repo.repo, "sh"),
    ).address as string;
    await seedSpace(setup.socket, shell);
    skipOnboarding(root);
    const desktop = new URL("../../apps/desktop/", import.meta.url).pathname;
    app = await _electron.launch({
      executablePath: execFileSync(process.execPath, ["-p", 'require("electron")'], {
        cwd: desktop,
        encoding: "utf8",
      }).trim(),
      args: [desktop, `--user-data-dir=${join(root, "desktop")}`],
      env: {
        ...setup.env,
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
    await expect(
      sidebar
        .locator('[data-slot="space-row"]')
        .filter({ hasText: "sigo" })
        .locator('[data-slot="space-branch"]'),
    ).toHaveText("main", { timeout: 20_000 });
    await expect(worktreeRows(sidebar)).toHaveCount(0);

    // ⌘T（主进程截获）打开弹窗；默认落点是仓库主工作树，下面有「新建 worktree」链接。
    await page.getByRole("region", { name: "Terminal output" }).first().focus();
    await nativeKey(app, "T", ["meta"]);
    const dialog = page.getByRole("dialog", { name: "新建终端" });
    await expect(dialog).toBeVisible();
    await fillNewWorktree(dialog, "sigo-23", "feat/sigo-23");
    await page.screenshot({ path: join(evidence, "desktop-new-worktree-dialog.png") });
    await dialog.getByLabel("任务名").fill("新 worktree 任务");
    await nativeKey(app, "Enter", ["meta"]);
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });

    const terminal = await terminalOfTab(setup.socket, "新 worktree 任务");
    if (!terminal) throw new Error("布局里没有新标签。");
    const { target, cwd } = await verifyCreated(setup, repo, root, terminal, "feat/sigo-23");
    // 侧栏子行随即出现：目录名和分支。
    const row = worktreeRows(sidebar).filter({ hasText: "sigo-23" });
    await expect(row.locator('[data-slot="worktree-name"]')).toHaveText("sigo-23", {
      timeout: 10_000,
    });
    await expect(row.locator('[data-slot="worktree-branch"]')).toHaveText("feat/sigo-23");
    await page.screenshot({ path: join(evidence, "desktop-new-worktree-created.png") });

    // 再开一次，用已存在的分支名：环境拒绝，弹窗给出提示，不建目录。
    await nativeKey(app, "T", ["meta"]);
    await expect(dialog).toBeVisible();
    // 默认落点跟着焦点窗格，已经是新 worktree：分支从它的 HEAD 建。
    await fillNewWorktree(dialog, "dup", "feat/sigo-23", "sigo-23（feat/sigo-23）");
    await nativeKey(app, "Enter", ["meta"]);
    await expect(dialog.getByRole("alert")).toContainText("同名的 worktree 目录或分支已经存在");
    expect(existsSync(join(root, "sigo.worktrees", "dup"))).toBe(false);
    console.log("桌面新建 worktree", { terminal, target, cwd });
  } finally {
    try {
      await app?.close();
    } finally {
      try {
        if (started) setup.core("server", "stop");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});

test("Web：同一个弹窗经中继新建 worktree，终端开在新工作树里，侧栏随即出现子行，钩子不执行", async ({
  page,
  browser,
}) => {
  test.skip(!hc, "需要隔离测试用的 hc（SIGO_TEST_HC）。");
  const root = realpathSync(mkdtempSync("/tmp/sigo-new-wt-web-"));
  const setup = isolatedCore(root);
  const repo = repository(root, setup.git);
  let started = false;
  let linked: LinkedEnvironment | undefined;
  try {
    setup.core("server", "start");
    started = true;
    const shell = JSON.parse(
      setup.core("run", "--bg", "--no-parent", "--no-notify", "--json", "--cwd", repo.repo, "sh"),
    ).address as string;
    await seedSpace(setup.socket, shell);
    linked = await startLinkedEnvironment({
      browser,
      root,
      coreSocket: setup.socket,
    });
    await linked.signIn(page);
    await page.goto(linked.remoteHref);
    await linked.confirmDevices(page);
    const evidence = process.env.SIGO_EVIDENCE_DIR ?? root;
    await expect(page.getByRole("region", { name: "Terminal output" })).toHaveCount(1, {
      timeout: 20_000,
    });

    await page
      .getByRole("region", { name: "标签栏" })
      .getByRole("button", { name: "新建终端" })
      .click();
    const dialog = page.getByRole("dialog", { name: "新建终端" });
    await fillNewWorktree(dialog, "sigo-23", "web/sigo-23");
    await dialog.getByLabel("任务名").fill("Web worktree 任务");
    await dialog.getByRole("button", { name: /创建/ }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });

    const terminal = await terminalOfTab(setup.socket, "Web worktree 任务");
    if (!terminal) throw new Error("布局里没有新标签。");
    const { target } = await verifyCreated(setup, repo, root, terminal, "web/sigo-23");
    const row = worktreeRows(page).filter({ hasText: "sigo-23" });
    await expect(row.locator('[data-slot="worktree-branch"]')).toHaveText("web/sigo-23", {
      timeout: 10_000,
    });
    await page.screenshot({ path: join(evidence, "web-new-worktree-created.png") });
    console.log("Web 新建 worktree", { terminal, target });
  } finally {
    try {
      await linked?.dispose();
    } finally {
      try {
        if (started) setup.core("server", "stop");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});
