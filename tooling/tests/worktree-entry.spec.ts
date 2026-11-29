import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { layoutRpc, startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

// SIGO-199：工作树入口。侧栏电脑组头列出当前 Space 实际仓库里的检出：
// 已有 Space 的直接进入原 Space 和终端，不开第二个 shell；没有 Space 的以该检出目录新建 Space；
// 新建工作树成功后直接进入它的 Space，失败可重试且复用已建好的工作树。
// 期望值来自独立来源：测试自己用 git 造仓库和工作树，布置由 core 的计划给出，新建后用 git 和布局文档核对
// 目录、分支、终端 cwd 和 Space 数量。默认跑协议夹具（terminal.run 可注入启动失败）；真实 core 用例需 SIGO_TEST_HC。

const hc = process.env.SIGO_TEST_HC;

// 工作树弹窗的无障碍：对弹窗跑 axe（WCAG 2.x A/AA），只认这一段里的违规。
const axeSource = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

type AxeViolation = { id: string; nodes: { target: unknown[] }[] };

async function dialogViolations(page: Page): Promise<AxeViolation[]> {
  // 工作台页面有 CSP，内联 script 被拦；evaluate 走运行时求值。
  await page.evaluate(axeSource);
  return page.evaluate(async (tags) => {
    const { axe } = window as unknown as {
      axe: {
        run: (context: string, options: unknown) => Promise<{ violations: AxeViolation[] }>;
      };
    };
    const result = await axe.run('[data-slot="dialog-content"]', {
      runOnly: { type: "tag", values: tags },
    });
    return result.violations;
  }, AXE_TAGS);
}

type Git = (cwd: string, ...args: string[]) => string;

function gitRunner(root: string): Git {
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: root,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  };
  return (cwd, ...args) => execFileSync("git", args, { env, cwd, encoding: "utf8", stdio: "pipe" });
}

/** 主检出 `<root>/sigo`，带一个关联工作树 `sigo-feat`（feat/x）和一个没有 Space 的 `sigo-idle`。 */
function repository(root: string, git: Git) {
  const repo = join(root, "sigo");
  git(root, "init", "-q", "-b", "main", repo);
  git(repo, "commit", "-q", "--allow-empty", "-m", "first");
  git(repo, "worktree", "add", "-q", "-b", "feat/x", join(root, "sigo-feat"));
  git(repo, "worktree", "add", "-q", "-b", "idle", join(root, "sigo-idle"));
  return {
    repo,
    feat: join(root, "sigo-feat"),
    idle: join(root, "sigo-idle"),
    target: (name: string) => join(root, "sigo.worktrees", name),
  };
}

function space(id: string, name: string, terminal: string, folder: string) {
  return {
    id,
    name,
    folder,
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

async function writeSpaces(socket: string, spaces: object[]) {
  const reply = await layoutRpc(socket, "doc.set", { version: 0, value: { spaces } });
  expect(reply.result).toEqual({ version: 1 });
}

async function readSpaces(socket: string) {
  return (
    (await layoutRpc(socket, "doc.get")).result as {
      value: {
        spaces: { id: string; folder?: string; tabs: { id: string; root: unknown }[] }[];
      };
    }
  ).value.spaces;
}

const groupOf = (page: Page) => page.locator('[data-slot="computer-spaces"]');
const rows = (page: Page) => page.locator('[data-slot="space-row"]');
const row = (page: Page, id: string) =>
  page.locator(`[data-slot="space-row"][data-space-id="${id}"]`);

/** 从组头打开工作树入口。 */
async function openWorktrees(page: Page) {
  await groupOf(page).getByRole("button", { name: "打开或新建工作树" }).click();
  return page.getByRole("dialog", { name: "工作树" });
}

/** 弹窗里的一个检出按钮（按路径）。 */
const choice = (dialog: ReturnType<Page["getByRole"]>, path: string) =>
  dialog.locator(`[data-slot="worktree-choice"][data-worktree-path="${path}"]`);

test("工作树入口：已有 Space 直接进入不开 shell，没有 Space 的检出以该目录新建并归组", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const root = realpathSync(mkdtempSync("/tmp/sigo-worktree-entry-"));
  const git = gitRunner(root);
  const repo = repository(root, git);
  const socket = join(root, "core", "core.sock");
  const core = await startCore(join(root, "core"), "worktree-entry", socket, {
    extraTerminals: ["main-shell", "feat-shell"],
  });
  const runs = core.runs ?? [];
  let local: LocalEnvironment | undefined;
  try {
    await writeSpaces(socket, [
      space("sp-main", "sigo", "t8", repo.repo),
      space("sp-feat", "工作树 A", "t9", repo.feat),
    ]);
    local = await startLocalEnvironment({ root, coreSocket: socket });
    await local.signIn(page);
    await page.goto(local.href);
    // 当前 Space 是第一个 Space（主检出）；仓库投影读到主检出和两个关联工作树。
    await expect(row(page, "sp-main").locator('[data-slot="space-branch"]')).toHaveText("main", {
      timeout: 20_000,
    });
    await row(page, "sp-main").click();
    await expect(row(page, "sp-main")).toHaveAttribute("aria-pressed", "true");

    const dialog = await openWorktrees(page);
    // 三个真实检出都在；已有 Space 的两个标出对应 Space，没有 Space 的 idle 不标。
    await expect(dialog.locator('[data-slot="worktree-choice"]')).toHaveCount(3);
    await expect(choice(dialog, repo.repo)).toContainText("主检出");
    await expect(choice(dialog, repo.repo).locator('[data-slot="worktree-opened"]')).toContainText(
      "已打开",
    );
    await expect(choice(dialog, repo.feat)).toHaveAttribute("data-opened", "true");
    await expect(choice(dialog, repo.idle)).not.toHaveAttribute("data-opened", "true");
    await expect(dialog).toContainText(repo.idle);
    const evidence = process.env.SIGO_EVIDENCE_DIR ?? root;
    await page.screenshot({ path: join(evidence, "worktree-entry-dialog.png") });

    // 选择已有 Space 的检出：进入原来的 Space 和终端，夹具没有收到任何 terminal.run。
    await choice(dialog, repo.feat).click();
    await expect(dialog).toHaveCount(0);
    await expect(row(page, "sp-feat")).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.locator('[data-slot="pane-card"]').filter({ hasText: "feat-shell" }),
    ).toBeVisible({ timeout: 20_000 });
    expect(runs).toHaveLength(0);

    // 没有 Space 的检出：以它自己的目录新建 Space，只开一个 shell，首个终端 cwd 就是这个检出。
    const again = await openWorktrees(page);
    await expect(choice(again, repo.idle)).not.toHaveAttribute("data-opened", "true");
    // 窄视口与无障碍：检出按钮仍是原生按钮，键盘聚焦后回车即可新建；弹窗没有 WCAG A/AA 违规。
    await page.setViewportSize({ width: 760, height: 620 });
    await expect(choice(again, repo.idle)).toBeInViewport();
    expect(await dialogViolations(page)).toEqual([]);
    await page.screenshot({ path: join(evidence, "worktree-entry-narrow.png") });
    await choice(again, repo.idle).focus();
    await expect(choice(again, repo.idle)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(again).toHaveCount(0, { timeout: 30_000 });
    await expect(rows(page)).toHaveCount(3);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.cwd).toBe(repo.idle);
    const created = (await readSpaces(socket)).find(({ folder }) => folder === repo.idle);
    expect(created).toBeDefined();
    expect(created?.tabs).toHaveLength(1);
    // 首个终端带共享的 herdr.space / herdr.tab 标签，Herdr App 和 rodeo 按同一份文档挂载这个 Space。
    expect(core.runs[0]?.labels).toMatchObject({
      "herdr.space": created!.id,
      "herdr.tab": created!.tabs[0]!.id,
    });
    expect(await row(page, created!.id).getAttribute("aria-pressed")).toBe("true");
    // 侧栏按既定规则归组：新建的关联工作树 Space 缩进在第一个主检出 Space 下。
    await expect(row(page, created!.id)).toHaveAttribute("data-nested", "true", {
      timeout: 20_000,
    });
    await expect(row(page, created!.id)).toContainText("sigo-idle");
    await page.screenshot({ path: join(evidence, "worktree-entry-created.png") });
    console.log("工作树入口：已有与新建 Space", {
      idle: repo.idle,
      address: runs[0]?.address,
    });
  } finally {
    try {
      await local?.dispose();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("工作树入口：非法名字和同名分支有提示；工作树已建但 shell 启动失败后重试复用，只留一个 Space", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const root = realpathSync(mkdtempSync("/tmp/sigo-worktree-entry-fail-"));
  const git = gitRunner(root);
  const repo = repository(root, git);
  // 已存在的同名工作树：用另一个分支名再建会被 git 拒绝（worktree_exists）。
  git(
    repo.repo,
    "worktree",
    "add",
    "-q",
    "-b",
    "taken-branch",
    join(root, "sigo.worktrees", "taken"),
  );
  const socket = join(root, "core", "core.sock");
  // 第一次 terminal.run 失败：模拟工作树已建好、shell 没起来。
  const core = await startCore(join(root, "core"), "worktree-entry-fail", socket, {
    extraTerminals: ["main-shell"],
    failRuns: 1,
  });
  const runs = core.runs ?? [];
  let local: LocalEnvironment | undefined;
  try {
    await writeSpaces(socket, [space("sp-main", "sigo", "t8", repo.repo)]);
    local = await startLocalEnvironment({ root, coreSocket: socket });
    await local.signIn(page);
    await page.goto(local.href);
    await expect(row(page, "sp-main").locator('[data-slot="space-branch"]')).toHaveText("main", {
      timeout: 20_000,
    });
    const evidence = process.env.SIGO_EVIDENCE_DIR ?? root;

    const dialog = await openWorktrees(page);
    await dialog.getByRole("button", { name: "新建工作树" }).click();
    const fields = dialog.getByRole("group", { name: "新建 worktree" });
    await expect(fields).toContainText("从 sigo（main） 的 HEAD 新建");
    const name = fields.getByLabel("worktree 名字");
    const branch = fields.getByLabel("分支");

    // 非法名字：客户端先挡，环境不被调用。
    await name.fill("Bad Name");
    await branch.fill("feat/sigo-3");
    await dialog.getByRole("button", { name: "新建并打开" }).click();
    await expect(dialog.getByRole("alert")).toContainText("worktree 名字只能用");
    expect(runs).toHaveLength(0);

    // Git 冲突：同名工作树已在，换个分支也建不成，提示换名字。
    await name.fill("taken");
    await branch.fill("another");
    await dialog.getByRole("button", { name: "新建并打开" }).click();
    await expect(dialog.getByRole("alert")).toContainText("同名的 worktree 目录或分支已经存在");
    expect(runs).toHaveLength(0);
    await page.screenshot({ path: join(evidence, "worktree-entry-conflict.png") });

    // 工作树能建，但首个 shell 启动失败：弹窗给出重试提示，还没有新 Space。
    await name.fill("sigo-3");
    await branch.fill("feat/sigo-3");
    await dialog.getByRole("button", { name: "新建并打开" }).click();
    await expect(dialog.getByRole("alert")).toContainText("没有建成工作树 Space，请重试。", {
      timeout: 30_000,
    });
    expect(existsSync(repo.target("sigo-3"))).toBe(true);
    expect(git(repo.target("sigo-3"), "symbolic-ref", "--short", "HEAD").trim()).toBe(
      "feat/sigo-3",
    );
    expect(await readSpaces(socket)).toHaveLength(1);
    await page.screenshot({ path: join(evidence, "worktree-entry-start-failed.png") });

    // 重试同一个手势：复用已建好的工作树，只开一个 shell、只留一个 Space。
    await dialog.getByRole("button", { name: "新建并打开" }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    await expect(rows(page)).toHaveCount(2);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.cwd).toBe(repo.target("sigo-3"));
    const created = (await readSpaces(socket)).find(
      ({ folder }) => folder === repo.target("sigo-3"),
    );
    expect(created).toBeDefined();
    expect(created?.tabs).toHaveLength(1);
    await expect(row(page, created!.id)).toHaveAttribute("data-nested", "true", {
      timeout: 20_000,
    });
    await page.screenshot({ path: join(evidence, "worktree-entry-retried.png") });
    console.log("工作树入口：失败重试", {
      target: repo.target("sigo-3"),
      address: runs[0]?.address,
    });
  } finally {
    try {
      await local?.dispose();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test.describe("真实 core", () => {
  test.skip(!hc, "需要隔离测试用的 hc（SIGO_TEST_HC）。");
  test.setTimeout(180_000);

  test("工作树入口在真实 core 上打开已有检出、在空闲检出新建、并新建工作树后进入", async ({
    page,
  }) => {
    const root = realpathSync(mkdtempSync("/tmp/sigo-worktree-entry-hc-"));
    const git = gitRunner(root);
    const repo = repository(root, git);
    const socket = join(root, "hc.sock");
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
    let local: LocalEnvironment | undefined;
    let started = false;
    try {
      core("server", "start");
      started = true;
      const mainShell = run("main-shell", repo.repo);
      const featShell = run("feat-shell", repo.feat);
      await writeSpaces(socket, [
        space("sp-main", "sigo", mainShell, repo.repo),
        space("sp-feat", "工作树 A", featShell, repo.feat),
      ]);
      local = await startLocalEnvironment({ root, coreSocket: socket, env });
      await local.signIn(page);
      await page.goto(local.href);
      await expect(row(page, "sp-main").locator('[data-slot="space-branch"]')).toHaveText("main", {
        timeout: 30_000,
      });
      await row(page, "sp-main").click();
      const evidence = process.env.SIGO_EVIDENCE_DIR ?? root;

      // 已有 Space 的检出：进入原来的标签和终端，core 里的终端数量不变。
      const before = (JSON.parse(core("ls", "--json", "--all")) as { terminals: unknown[] })
        .terminals.length;
      const dialog = await openWorktrees(page);
      await choice(dialog, repo.feat).click();
      await expect(row(page, "sp-feat")).toHaveAttribute("aria-pressed", "true");
      await expect(
        page.locator('[data-slot="pane-card"]').filter({ hasText: "feat-shell" }),
      ).toBeVisible({ timeout: 30_000 });
      expect(
        (JSON.parse(core("ls", "--json", "--all")) as { terminals: unknown[] }).terminals.length,
      ).toBe(before);

      // 空闲检出：以它自己的目录新建 Space，真实终端的 cwd 就是这个检出。
      const again = await openWorktrees(page);
      await choice(again, repo.idle).click();
      await expect(again).toHaveCount(0, { timeout: 60_000 });
      await expect(rows(page)).toHaveCount(3);
      const idleSpace = (await readSpaces(socket)).find(({ folder }) => folder === repo.idle);
      expect(idleSpace).toBeDefined();
      const idleTerminal = JSON.stringify(idleSpace!.tabs).match(/"terminal":"([^"]+)"/)?.[1];
      expect(idleTerminal).toBeTruthy();
      expect(JSON.parse(core("get", idleTerminal!, "--json")) as object).toMatchObject({
        state: "live",
        cwd: repo.idle,
        labels: { "herdr.space": idleSpace!.id, "herdr.tab": idleSpace!.tabs[0]!.id },
      });
      await page.screenshot({ path: join(evidence, "worktree-entry-hc-idle.png") });

      // 新建工作树：建好后直接进入新 Space，首个真实终端的 cwd 是新工作树。
      await row(page, idleSpace!.id).click();
      const third = await openWorktrees(page);
      await third.getByRole("button", { name: "新建工作树" }).click();
      const fields = third.getByRole("group", { name: "新建 worktree" });
      await fields.getByLabel("worktree 名字").fill("sigo-new");
      await fields.getByLabel("分支").fill("feat/sigo-new");
      await third.getByRole("button", { name: "新建并打开" }).click();
      await expect(third).toHaveCount(0, { timeout: 60_000 });
      const target = repo.target("sigo-new");
      expect(git(target, "symbolic-ref", "--short", "HEAD").trim()).toBe("feat/sigo-new");
      await expect(rows(page)).toHaveCount(4);
      const newSpace = (await readSpaces(socket)).find(({ folder }) => folder === target);
      expect(newSpace).toBeDefined();
      const newTerminal = JSON.stringify(newSpace!.tabs).match(/"terminal":"([^"]+)"/)?.[1];
      expect(newTerminal).toBeTruthy();
      expect(JSON.parse(core("get", newTerminal!, "--json")) as object).toMatchObject({
        state: "live",
        cwd: target,
        labels: { "herdr.space": newSpace!.id, "herdr.tab": newSpace!.tabs[0]!.id },
      });
      await expect(row(page, newSpace!.id)).toHaveAttribute("data-nested", "true", {
        timeout: 20_000,
      });
      await page.screenshot({ path: join(evidence, "worktree-entry-hc-new.png") });
      console.log("工作树入口（真实 core）", {
        mainShell,
        featShell,
        idleTerminal,
        newTerminal,
        target,
      });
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
});
