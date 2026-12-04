import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { evidenceDir, expectStableVersion, layoutRpc } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

// SIGO-198：侧栏只列共享布局里的真实 Space，按各 Space 实际所在的检出归组。
// 关联工作树 Space 缩进在仓库第一个主检出 Space 下；没有主检出 Space 时留在顶层；磁盘上没有 Space 的工作树不出现；
// 同名独立仓库、同一仓库的多个主检出 Space、无 Git 的 Space 各按身份处理；终端换目录后重新归组。
// 归组后的顺序写回共享布局，与 Herdr App 的 space.move 收敛到同一顺序（这里核对文档和重复写入）。
// 期望值来自独立来源：测试自己用 git 造仓库和关联工作树，终端的 cwd 由 core 给出，布局直接写进 core 的文档。
// 需要隔离的真实 core（SIGO_TEST_HC）；临时 HOME/XDG、显式 socket，结束时停掉。

const hc = process.env.SIGO_TEST_HC;

/** 本机是否装了某个外部客户端（rodeo / Herdr）；没装时显式 skip 并写原因。 */
function hasCommand(name: string): boolean {
  try {
    execFileSync("sh", ["-c", `command -v ${name}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

// 侧栏的无障碍：对 Spaces 段跑 axe（WCAG 2.x A/AA），只认这一段的违规。
const axeSource = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

type AxeViolation = { id: string; nodes: { target: unknown[] }[] };

async function sidebarViolations(page: Page): Promise<AxeViolation[]> {
  // 工作台页面有 CSP，不能用 addScriptTag 注入内联脚本；evaluate 走运行时求值，不受 script-src 限制。
  await page.evaluate(axeSource);
  return page.evaluate(async (tags) => {
    const { axe } = window as unknown as {
      axe: {
        run: (context: string, options: unknown) => Promise<{ violations: AxeViolation[] }>;
      };
    };
    const result = await axe.run('[data-slot="sidebar-spaces"]', {
      runOnly: { type: "tag", values: tags },
    });
    return result.violations;
  }, AXE_TAGS);
}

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
  return {
    env,
    git,
    core,
    start() {
      core("server", "start");
    },
    /** 在指定 cwd 起一个 shell 终端，名字即窗格标题。 */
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
            "/bin/sh",
          ),
        ) as { address: string }
      ).address;
    },
    type(address: string, text: string) {
      // `hc send` 粘贴文本并回车；`hc keys` 只收按键名。
      core("send", address, text);
    },
    stop() {
      core("server", "stop");
    },
  };
}

function space(id: string, name: string, terminals: string[], folder = "") {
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

type Document = { version: number; value: { spaces: { id: string }[] } };

async function readDocument(socketPath: string) {
  return (await layoutRpc(socketPath, "doc.get")).result as Document;
}

async function writeSpaces(socketPath: string, spaces: object[]) {
  const { version } = await readDocument(socketPath);
  const reply = await layoutRpc(socketPath, "doc.set", { version, value: { spaces } });
  expect(reply.result).toEqual({ version: version + 1 });
}

const pane = (page: Page, title: string) =>
  page.locator('[data-slot="pane-card"]').filter({
    has: page.locator('[data-slot="pane-title"]', { hasText: new RegExp(`^${title}$`) }),
  });

const row = (sidebar: Locator, id: string) =>
  sidebar.locator(`[data-slot="space-row"][data-space-id="${id}"]`);

test("侧栏按真实工作树 Space 归组：缩进、顶层、只列真实 Space、顺序写回共享文档", async ({
  page,
}) => {
  test.skip(!hc, "需要隔离测试用的 hc（SIGO_TEST_HC）。");
  test.setTimeout(180_000);
  const root = realpathSync(mkdtempSync("/tmp/sigo-space-groups-"));
  const socket = join(root, "hc.sock");
  const core = isolatedCore(root, socket);
  let started = false;
  let local: LocalEnvironment | undefined;
  try {
    // 仓库 sigo：主检出 + 两个关联工作树（sigo-b 没有 Space）。另一个同名仓库 other/sigo 是独立仓库。
    const repo = join(root, "sigo");
    core.git(root, "init", "-q", "-b", "main", repo);
    core.git(repo, "commit", "-q", "--allow-empty", "-m", "first");
    core.git(repo, "worktree", "add", "-q", "-b", "feat/a", join(root, "sigo-a"));
    core.git(repo, "worktree", "add", "-q", "-b", "feat/b", join(root, "sigo-b"));
    const other = join(root, "other", "sigo");
    mkdirSync(join(root, "other"));
    core.git(root, "init", "-q", "-b", "trunk", other);
    core.git(other, "commit", "-q", "--allow-empty", "-m", "other");
    // 只在关联工作树上工作的仓库：没有主检出 Space，它的 Space 应该留在顶层。
    const berth = join(root, "berth");
    core.git(root, "init", "-q", "-b", "main", berth);
    core.git(berth, "commit", "-q", "--allow-empty", "-m", "berth");
    core.git(berth, "worktree", "add", "-q", "-b", "wip", join(root, "berth-wip"));
    const plain = join(root, "notes");
    mkdirSync(plain);

    core.start();
    started = true;
    const main = core.run("main-shell", repo);
    const mainSecond = core.run("main-shell-2", repo);
    const worktree = core.run("wt-shell", join(root, "sigo-a"));
    const otherShell = core.run("other-shell", other);
    const orphanShell = core.run("berth-wt-shell", join(root, "berth-wip"));
    const noteShell = core.run("note-shell", plain);
    await writeSpaces(socket, [
      space("sp-wt", "工作树 A", [worktree]),
      space("sp-note", "笔记", [noteShell], plain),
      space("sp-main", "sigo-1", [main]),
      space("sp-main2", "sigo-2", [mainSecond]),
      space("sp-other", "sigo-other", [otherShell]),
      space("sp-orphan", "仅有工作树", [orphanShell]),
      // Git 信息不可用的 Space：终端已不在目录里，folder 也不存在；它仍然是一个可以打开的 Space。
      space("sp-missing", "缺失", ["t-missing"], join(root, "missing-repo")),
      // 已删 worktree：Git 算不出仓库，但 folder 仍在主检出的 .worktrees 下，应缩进到它下面。
      space("sp-gone-wt", "已删工作树", ["t-missing"], join(repo, ".worktrees", "gone")),
    ]);

    local = await startLocalEnvironment({ root, coreSocket: socket });
    await local.signIn(page);
    await page.goto(local.href);
    const sidebar = page.getByRole("complementary", { name: "Sidebar" });
    const evidence = evidenceDir("SIGO-198");
    const rows = sidebar.locator('[data-slot="space-row"]');
    const order = () =>
      rows.evaluateAll((elements) =>
        elements.map((element) => element.getAttribute("data-space-id")),
      );

    // 关联工作树 Space 没动位置前先写进文档：[工作树, 笔记, 主检出, 主检出 2, 独立仓库, 缺失, 已删工作树]。
    // 归组后显示：笔记、sigo-1、缩进的工作树 A、缩进的已删工作树、sigo-2、sigo-other、仅有工作树（顶层）、缺失。
    await expect(row(sidebar, "sp-main").locator('[data-slot="space-branch"]')).toHaveText("main", {
      timeout: 20_000,
    });
    await expect
      .poll(order, { timeout: 20_000 })
      .toEqual([
        "sp-note",
        "sp-main",
        "sp-wt",
        "sp-gone-wt",
        "sp-main2",
        "sp-other",
        "sp-orphan",
        "sp-missing",
      ]);
    await expect(row(sidebar, "sp-wt")).toHaveAttribute("data-nested", "true");
    await expect(row(sidebar, "sp-main")).not.toHaveAttribute("data-nested", "true");
    // worktree 目录已删、Git 算不出仓库时，仍按 folder 路径缩进到主检出下。
    await expect(row(sidebar, "sp-gone-wt")).toHaveAttribute("data-nested", "true");
    // 同一仓库的第二个主检出 Space 保持顶层；独立仓库的同名仓库也不互相缩进。
    await expect(row(sidebar, "sp-main2")).not.toHaveAttribute("data-nested", "true");
    await expect(row(sidebar, "sp-other")).not.toHaveAttribute("data-nested", "true");
    // 只在关联工作树上工作的仓库没有主检出 Space：它的 Space 留在顶层。
    await expect(row(sidebar, "sp-orphan")).not.toHaveAttribute("data-nested", "true");

    // 分支和落后数取各自所在的检出，不是主工作树的。
    await expect(row(sidebar, "sp-wt").locator('[data-slot="space-branch"]')).toHaveText("feat/a");
    await expect(row(sidebar, "sp-main").locator('[data-slot="space-branch"]')).toHaveText("main");
    await expect(row(sidebar, "sp-other").locator('[data-slot="space-branch"]')).toHaveText(
      "trunk",
    );
    // 无 Git 的 Space 没有分支；磁盘上没有 Space 的 sigo-b 不出现，也不画 worktree 子行。
    await expect(row(sidebar, "sp-note").locator('[data-slot="space-branch"]')).toHaveCount(0);
    await expect(row(sidebar, "sp-missing").locator('[data-slot="space-branch"]')).toHaveCount(0);
    await expect(rows.filter({ hasText: "sigo-b" })).toHaveCount(0);
    await expect(sidebar.locator('[data-slot="worktree-row"]')).toHaveCount(0);
    await expect(rows).toHaveCount(8);
    await page.screenshot({ path: join(evidence, "space-worktree-groups.png") });

    // 归组顺序写回共享布局：Space 一个不少，顺序与侧栏一致；之后没有新的往返改写。
    await expect
      .poll(async () => (await readDocument(socket)).value.spaces.map(({ id }) => id), {
        timeout: 20_000,
      })
      .toEqual([
        "sp-note",
        "sp-main",
        "sp-wt",
        "sp-gone-wt",
        "sp-main2",
        "sp-other",
        "sp-orphan",
        "sp-missing",
      ]);
    const settled = await readDocument(socket);
    // 之后没有新的往返改写：版本在至少一个 5 秒轮询周期内不变，不靠固定 sleep 再单次比较。
    await expectStableVersion(async () => (await readDocument(socket)).version, settled.version);

    // 点关联工作树的 Space：进入它的真实布局，焦点终端是那个工作树里的 shell。
    await row(sidebar, "sp-wt").click();
    await expect(row(sidebar, "sp-wt")).toHaveAttribute("aria-pressed", "true");
    await expect(pane(page, "wt-shell")).toBeVisible({ timeout: 20_000 });
    // Git 信息不可用的 Space 仍能打开。
    await row(sidebar, "sp-missing").click();
    await expect(row(sidebar, "sp-missing")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => new URL(page.url()).searchParams.get("space")).toBe("sp-missing");

    // 终端换目录到关联工作树 sigo-b：笔记归组到主检出下，侧栏和共享文档一起更新。
    core.type(noteShell, `cd ${join(root, "sigo-b")}`);
    await expect
      .poll(() => row(sidebar, "sp-note").getAttribute("data-nested"), {
        timeout: 30_000,
        intervals: [250, 500, 1000, 2000],
      })
      .toBe("true");
    await expect
      .poll(order, { timeout: 20_000 })
      .toEqual([
        "sp-main",
        "sp-note",
        "sp-wt",
        "sp-gone-wt",
        "sp-main2",
        "sp-other",
        "sp-orphan",
        "sp-missing",
      ]);
    await expect
      .poll(async () => (await readDocument(socket)).value.spaces.map(({ id }) => id), {
        timeout: 20_000,
      })
      .toEqual([
        "sp-main",
        "sp-note",
        "sp-wt",
        "sp-gone-wt",
        "sp-main2",
        "sp-other",
        "sp-orphan",
        "sp-missing",
      ]);
    await page.screenshot({ path: join(evidence, "space-worktree-groups-regrouped.png") });

    // 另一端（外部客户端）把顺序改回去：Sigo 按最新文档重放归组，收敛回同一顺序，不会覆盖别的字段。
    const external = await readDocument(socket);
    const byId = new Map(external.value.spaces.map((item) => [item.id, item]));
    const reset = [
      "sp-wt",
      "sp-note",
      "sp-main",
      "sp-main2",
      "sp-other",
      "sp-orphan",
      "sp-missing",
      "sp-gone-wt",
    ].map((id) => byId.get(id)!);
    expect(
      (
        await layoutRpc(socket, "doc.set", {
          version: external.version,
          value: { ...external.value, spaces: reset },
        })
      ).result,
    ).toEqual({ version: external.version + 1 });
    await expect
      .poll(order, { timeout: 20_000 })
      .toEqual([
        "sp-main",
        "sp-wt",
        "sp-note",
        "sp-gone-wt",
        "sp-main2",
        "sp-other",
        "sp-orphan",
        "sp-missing",
      ]);
    await expect
      .poll(async () => (await readDocument(socket)).value.spaces.map(({ id }) => id), {
        timeout: 20_000,
      })
      .toEqual([
        "sp-main",
        "sp-wt",
        "sp-note",
        "sp-gone-wt",
        "sp-main2",
        "sp-other",
        "sp-orphan",
        "sp-missing",
      ]);
    await page.screenshot({ path: join(evidence, "space-worktree-groups-external.png") });

    // 键盘：行是原生按钮，Tab 聚焦后回车打开；关联工作树的行同样可以键盘进入。
    await row(sidebar, "sp-main").focus();
    await expect(row(sidebar, "sp-main")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(row(sidebar, "sp-main")).toHaveAttribute("aria-pressed", "true");
    await expect(pane(page, "main-shell")).toBeVisible({ timeout: 20_000 });
    await row(sidebar, "sp-wt").focus();
    await page.keyboard.press("Enter");
    await expect(row(sidebar, "sp-wt")).toHaveAttribute("aria-pressed", "true");
    await expect(pane(page, "wt-shell")).toBeVisible({ timeout: 20_000 });

    // 窄视口：行仍在、关联行仍缩进；Spaces 段没有 axe 的 WCAG A/AA 违规。
    // 例外：WCAG 2.5.8 目标尺寸（2.5.8 / target-size）对密集行和 20px 的「＋」按钮报尺寸不足，
    // 这是工作台侧栏既有的紧凑行样式（SIGO-197 及更早），不因本票的归组引入；记进证据的偏差。
    await page.setViewportSize({ width: 760, height: 620 });
    await expect(rows).toHaveCount(8);
    await expect(row(sidebar, "sp-wt")).toBeVisible();
    await expect(row(sidebar, "sp-wt")).toHaveAttribute("data-nested", "true");
    const violations = await sidebarViolations(page);
    expect(violations.filter(({ id }) => id !== "target-size")).toEqual([]);
    // 只容忍已知的 target-size：Space 行按钮和组头 20px 的「＋」「工作树」两个按钮，节点数不超过「行数 + 2」。
    // 规则按节点选择器和数量核对，以后同类新回退不会被整体过滤掉（SIGO-198 review J5）。
    const targetSize = violations
      .filter(({ id }) => id === "target-size")
      .flatMap(({ nodes }) => nodes);
    expect(targetSize.length).toBeLessThanOrEqual(9);
    for (const { target } of targetSize) {
      const selectors = target.filter((part): part is string => typeof part === "string");
      expect(selectors.length).toBeGreaterThan(0);
      expect(
        selectors.every(
          (selector) =>
            /^button\[data-space-id="[^"]+"\]$/.test(selector) ||
            // 组头两个 20px 按钮只按可访问名认，任何 20px 目标不能靠类名放过（SIGO-199 review K6）。
            /^button\[aria-label="(Open or create worktree|New Space on this computer)"\]$/.test(
              selector,
            ),
        ),
      ).toBe(true);
    }
    await page.screenshot({ path: join(evidence, "space-worktree-groups-narrow.png") });

    console.log("侧栏按真实工作树 Space 归组", {
      main,
      mainSecond,
      worktree,
      otherShell,
      orphanShell,
      noteShell,
    });
  } finally {
    try {
      await local?.dispose();
    } finally {
      try {
        if (started) core.stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});

test("真实 core：Sigo 与 rodeo 终端共用同一份 herdr-app，归组顺序稳定（SIGO_TEST_THREE_CLIENTS=1）", async ({
  page,
}) => {
  test.skip(
    process.env.SIGO_TEST_THREE_CLIENTS !== "1" || !hc,
    "设 SIGO_TEST_THREE_CLIENTS=1 且安装 rodeo 时跑真实多端。",
  );
  test.skip(!hasCommand("rodeo"), "本机没有 rodeo。");
  test.setTimeout(180_000);
  const root = realpathSync(mkdtempSync("/tmp/sigo-space-groups-three-"));
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const socket = join(root, "herdr-core", "groups.sock");
  const core = isolatedCore(root, socket);
  const evidence = evidenceDir("SIGO-198");
  let started = false;
  let local: LocalEnvironment | undefined;
  let rodeo: string | undefined;
  try {
    const repo = join(root, "sigo");
    core.git(root, "init", "-q", "-b", "main", repo);
    core.git(repo, "commit", "-q", "--allow-empty", "-m", "first");
    core.git(repo, "worktree", "add", "-q", "-b", "feat/a", join(root, "sigo-a"));
    const plain = join(root, "notes");
    mkdirSync(plain);
    core.start();
    started = true;
    const main = core.run("main-shell", repo);
    const worktree = core.run("wt-shell", join(root, "sigo-a"));
    const noteShell = core.run("note-shell", plain);
    await writeSpaces(socket, [
      space("sp-wt", "工作树 A", [worktree]),
      space("sp-note", "笔记", [noteShell], plain),
      space("sp-main", "sigo-1", [main]),
    ]);

    local = await startLocalEnvironment({ root, coreSocket: socket });
    await local.signIn(page);
    await page.goto(local.href);
    const sidebar = page.getByRole("complementary", { name: "Sidebar" });
    const rows = sidebar.locator('[data-slot="space-row"]');
    const order = () =>
      rows.evaluateAll((elements) =>
        elements.map((element) => element.getAttribute("data-space-id")),
      );
    // Sigo 先按检出归组并写回。
    await expect.poll(order, { timeout: 30_000 }).toEqual(["sp-note", "sp-main", "sp-wt"]);
    const settled = await readDocument(socket);
    expect(settled.value.spaces.map(({ id }) => id)).toEqual(["sp-note", "sp-main", "sp-wt"]);

    // rodeo 跑在同一 core 的终端里，读同一份文档；终端内运行需要允许嵌套。
    mkdirSync(join(root, "rodeo"), { recursive: true });
    writeFileSync(join(root, "rodeo", "config.toml"), "[experimental]\nallow_nested = true\n");
    rodeo = (
      JSON.parse(
        core.core(
          "run",
          "--json",
          "--bg",
          "--no-parent",
          "--no-notify",
          "--name",
          "rodeo",
          "rodeo",
        ),
      ) as { address: string }
    ).address;
    await expect
      .poll(
        () => {
          try {
            return (JSON.parse(core.core("get", rodeo!, "--json")) as { state: string }).state;
          } catch {
            return "missing";
          }
        },
        { timeout: 15_000, intervals: [250, 500, 1000] },
      )
      .toBe("live");
    await expectStableVersion(async () => (await readDocument(socket)).version, settled.version);
    const shared = await readDocument(socket);
    const ids = shared.value.spaces.map(({ id }) => id);
    expect(ids).toEqual(expect.arrayContaining(["sp-note", "sp-main", "sp-wt"]));
    expect(ids.filter((id) => ["sp-note", "sp-main", "sp-wt"].includes(id))).toEqual([
      "sp-note",
      "sp-main",
      "sp-wt",
    ]);
    const versions = {
      rodeo: execFileSync("rodeo", ["--version"], { env: core.env }).toString().trim(),
      hc: execFileSync(hc!, ["--version"], { env: core.env }).toString().trim(),
    };
    console.log("Sigo 与 rodeo 共用布局", {
      ...versions,
      socket,
      docVersion: shared.version,
      spaces: ids,
      terminals: { main, worktree, noteShell, rodeo },
    });
    await page.screenshot({ path: join(evidence, "space-worktree-groups-rodeo.png") });
  } finally {
    if (rodeo) {
      try {
        core.core("kill", rodeo);
      } catch {
        // 终端可能已经结束。
      }
    }
    try {
      await local?.dispose();
    } finally {
      try {
        if (started) core.stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
});

test("真实 Herdr App 单独运行：把同一批 Space 收敛到与 Sigo 相同的顺序（SIGO_TEST_THREE_CLIENTS=1）", async () => {
  test.skip(
    process.env.SIGO_TEST_THREE_CLIENTS !== "1" || !hc,
    "设 SIGO_TEST_THREE_CLIENTS=1 且安装 Herdr App 时跑真实三端。",
  );
  test.skip(!existsSync("/Applications/Herdr.app/Contents/MacOS/Herdr"), "本机没有 Herdr App。");
  test.setTimeout(120_000);
  const root = realpathSync(mkdtempSync("/tmp/sigo-space-groups-herdr-"));
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const socket = join(root, "herdr-core", "herdr-only.sock");
  const core = isolatedCore(root, socket);
  let started = false;
  let herdr: ReturnType<typeof spawn> | undefined;
  try {
    const repo = join(root, "sigo");
    core.git(root, "init", "-q", "-b", "main", repo);
    core.git(repo, "commit", "-q", "--allow-empty", "-m", "first");
    core.git(repo, "worktree", "add", "-q", "-b", "feat/a", join(root, "sigo-a"));
    const plain = join(root, "notes");
    mkdirSync(plain);
    core.start();
    started = true;
    // 没有终端也能分组：Herdr 和我们一样用 Space 的 folder 作为落点。
    await writeSpaces(socket, [
      space("sp-wt", "工作树 A", [], join(root, "sigo-a")),
      space("sp-note", "笔记", [], plain),
      space("sp-main", "sigo-1", [], repo),
    ]);

    // 不打开 Sigo：只让 Herdr App 连同一个隔离 core，看它自己把文档改成什么顺序。
    herdr = spawn("/Applications/Herdr.app/Contents/MacOS/Herdr", [], {
      env: core.env,
      stdio: ["ignore", "ignore", "ignore"],
    });
    await expect
      .poll(async () => (await readDocument(socket)).value.spaces.map(({ id }) => id), {
        timeout: 40_000,
        intervals: [500, 1000, 2000],
      })
      .toEqual(["sp-note", "sp-main", "sp-wt"]);
    const converged = await readDocument(socket);
    expect(converged.value.spaces.map(({ id }) => id)).toEqual(["sp-note", "sp-main", "sp-wt"]);
    console.log("Herdr 单独收敛", {
      version: converged.version,
      herdr: execFileSync("defaults", [
        "read",
        "/Applications/Herdr.app/Contents/Info.plist",
        "CFBundleShortVersionString",
      ])
        .toString()
        .trim(),
      hc: execFileSync(hc!, ["--version"], { env: core.env }).toString().trim(),
    });
  } finally {
    herdr?.kill("SIGTERM");
    try {
      if (started) core.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
