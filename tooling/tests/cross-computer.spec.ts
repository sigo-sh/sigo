import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Locator } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { routeGitHub, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { runCompanion, runLogin } from "./companion-fixture.ts";
import { layoutRpc } from "./core-fixture.ts";
import { launchDesktop, signInDesktop } from "./desktop-fixture.ts";
import { nativeKey } from "./desktop-keyboard.ts";
import {
  createDevice,
  environmentRequest,
  proveDevice,
  randomToken,
} from "./environment-client.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

// F6a（SIGO-112）：跨电脑只读汇总。Companion 和桌面主进程用同一个仓库投影组件，布局读取经中继只发给受信设备；
// 桌面登录账号后经主进程和中继读账号下其他电脑的目录、布局（含仓库投影）和 Inbox，侧栏按电脑分组，
// 「全部电脑」筛选让 Inbox、Spaces 和 ⌘K 只看一台。期望值来自独立来源：测试自己用 git 造仓库、
// 用 hc 起终端并上报 agent 状态、直接写 core 的布局文档。隔离真实 core（临时 HOME/XDG、显式 socket），结束时停掉。

const hc = process.env.SIGO_TEST_HC;

/** 隔离 core：临时 HOME/XDG，socket 显式给出；`run` 起后台终端，返回地址。 */
function isolatedCore(root: string, socket: string) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: root,
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
    HC_SOCKET: socket,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  };
  const exec = (command: string, args: string[], cwd = root) =>
    execFileSync(command, args, { env, cwd, encoding: "utf8", timeout: 15_000, stdio: "pipe" });
  let started = false;
  return {
    socket,
    git: (cwd: string, ...args: string[]) => exec("git", args, cwd),
    start() {
      exec(hc!, ["server", "start"]);
      started = true;
    },
    run(name: string, cwd: string, ...argv: string[]) {
      const reply = exec(hc!, [
        "run",
        "--bg",
        "--no-parent",
        "--no-notify",
        "--json",
        "--name",
        name,
        "--cwd",
        cwd,
        "--",
        ...argv,
      ]);
      return (JSON.parse(reply) as { address: string }).address;
    },
    stop() {
      if (started) exec(hc!, ["server", "stop"]);
      started = false;
    },
  };
}

/** 一个上报「等你处理」的 agent 终端：OSC 7501 报 blocked，然后一直挂着。 */
function blockedAgent() {
  return [
    "/bin/sh",
    "-c",
    "printf '\\033]7501;state=blocked:kind=question\\033\\\\'; exec sleep 600",
  ];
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

async function writeSpaces(socket: string, spaces: object[]) {
  const current = await layoutRpc(socket, "doc.get");
  const { version } = current.result as { version: number };
  const reply = await layoutRpc(socket, "doc.set", { version, value: { spaces } });
  expect(reply.result).toEqual({ version: version + 1 });
}

/** 一个有上游的仓库：主工作树在 main，另有一个工作树。 */
function makeRepository(core: ReturnType<typeof isolatedCore>, root: string, name: string) {
  const origin = join(root, `${name}.git`);
  const repo = join(root, name);
  core.git(root, "init", "-q", "--bare", "-b", "main", origin);
  core.git(root, "clone", "-q", origin, repo);
  core.git(repo, "commit", "-q", "--allow-empty", "-m", "first");
  core.git(repo, "push", "-q", "-u", "origin", "main");
  core.git(repo, "worktree", "add", "-q", "-b", "feat/x", join(root, `${name}-feat`));
  return repo;
}

const spaceRow = (scope: Locator, name: string) =>
  scope.locator('[data-slot="space-row"]').filter({ hasText: name });

test.describe("经中继读另一台电脑的布局", () => {
  let linked: LinkedEnvironment | undefined;
  let core: ReturnType<typeof isolatedCore> | undefined;
  let root: string | undefined;

  test.afterEach(async () => {
    await linked?.dispose();
    core?.stop();
    if (root) rmSync(root, { recursive: true, force: true });
    linked = undefined;
    core = undefined;
    root = undefined;
  });

  test("受信设备拿到布局和仓库投影；未受信设备没有会话或证明不对时什么都拿不到", async ({
    browser,
  }) => {
    test.skip(!hc, "需要隔离测试用的 hc。");
    test.setTimeout(120_000);
    root = realpathSync(mkdtempSync("/tmp/sigo-cross-layout-"));
    core = isolatedCore(join(root, "core"), join(root, "core", "core.sock"));
    const repo = makeRepository(core, join(root, "core"), "beta");
    core.start();
    const terminal = core.run("beta-shell", repo, "/bin/sh");
    await writeSpaces(core.socket, [space("sp-beta", "beta", terminal)]);
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socket });
    const { target } = linked;

    // 受信设备：经账号代签 grant 后读目录，再读那个 core 的布局，回复里带 Space 的仓库投影。
    const trusted = await createDevice();
    const session = await linked.trust(trusted, { name: "MacBook Pro", kind: "computer" });
    const directory = await environmentRequest(
      target,
      "/api/terminals",
      await proveDevice(target, trusted, "directory", session),
      session,
    );
    expect(directory.status).toBe(200);
    const { cores } = directory.body as { cores: { coreId: string }[] };
    const coreId = cores[0]?.coreId;
    expect(coreId).toBeDefined();
    const readLayout = async (device: typeof trusted, token: string | null) =>
      environmentRequest(
        target,
        "/api/layout",
        { ...(await proveDevice(target, device, "layout-read", token)), coreId },
        token,
      );
    await expect(async () => {
      const layout = await readLayout(trusted, session);
      expect(layout.status).toBe(200);
      const body = layout.body as {
        value: { spaces: { name: string }[] };
        repositories?: Record<string, { branch: string | null; worktrees: unknown[] }>;
      };
      expect(body.value.spaces.map(({ name }) => name)).toEqual(["beta"]);
      expect(body.repositories?.["sp-beta"]?.branch).toBe("main");
      expect(body.repositories?.["sp-beta"]?.worktrees).toHaveLength(2);
    }).toPass({ timeout: 20_000 });

    // 未受信设备没有 AccessSession：连挑战都拿不到；自签一份证明去读布局也被拒，回复里没有布局和仓库投影。
    const stranger = await createDevice();
    const challenged = await environmentRequest(target, "/api/challenge", {
      purpose: "layout-read",
    });
    expect(challenged.status).toBe(401);
    const refused = await environmentRequest(target, "/api/layout", {
      ...(await stranger.prove("layout-read", randomToken())),
      coreId,
    });
    expect(refused.status).toBe(401);
    expect(refused.body).toEqual({ error: "session_required" });

    // 借用受信设备的会话、用自己的钥签名：证明对不上，同样什么都拿不到。
    const borrowed = await readLayout(stranger, session);
    expect(borrowed.status).toBe(403);
    expect(borrowed.body).toEqual({ error: "invalid_proof" });
  });
});

test.describe("Web 经 Companion 的仓库投影", () => {
  let linked: LinkedEnvironment | undefined;
  let core: ReturnType<typeof isolatedCore> | undefined;
  let root: string | undefined;

  test.afterEach(async () => {
    await linked?.dispose();
    core?.stop();
    if (root) rmSync(root, { recursive: true, force: true });
    linked = undefined;
    core = undefined;
    root = undefined;
  });

  test("Web：Space 行显示分支、worktree 数和 ↓N，新建终端可以选 worktree", async ({
    page,
    browser,
  }) => {
    test.skip(!hc, "需要隔离测试用的 hc。");
    test.setTimeout(150_000);
    root = realpathSync(mkdtempSync("/tmp/sigo-cross-web-"));
    const coreRoot = join(root, "core");
    core = isolatedCore(coreRoot, join(coreRoot, "core.sock"));
    const repo = makeRepository(core, coreRoot, "beta");
    // 上游多一个提交并已 fetch：落后 1。
    const other = join(coreRoot, "beta-other");
    core.git(coreRoot, "clone", "-q", join(coreRoot, "beta.git"), other);
    core.git(other, "commit", "-q", "--allow-empty", "-m", "upstream");
    core.git(other, "push", "-q", "origin", "main");
    core.git(repo, "fetch", "-q", "origin");
    core.start();
    const first = core.run("beta-shell", repo, "/bin/sh");
    const second = core.run("beta-two", repo, "/bin/sh");
    await writeSpaces(core.socket, [
      space("sp-beta", "beta", first),
      space("sp-beta-two", "beta-two", second),
    ]);
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socket });
    await linked.signIn(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(linked.remoteHref);
    await linked.confirmDevices(page);
    const evidence = process.env.SIGO_EVIDENCE_DIR ?? root;

    // 当前 Space 写分支并展开 worktree 子行；另一个 Space 写「main · 2 个 worktree」和 ↓1。
    const spaces = page.locator('[data-slot="sidebar-spaces"]');
    const current = spaceRow(spaces, "beta").first();
    await expect(current.locator('[data-slot="space-branch"]')).toHaveText("main", {
      timeout: 30_000,
    });
    await expect(current.locator('[data-slot="space-behind"]')).toHaveText("↓1");
    // 子行列主工作树以外的工作树（F5b）。
    await expect(spaces.locator('[data-slot="worktree-row"]')).toHaveCount(1);
    await expect(spaces.locator('[data-slot="worktree-name"]')).toHaveText("beta-feat");
    const two = spaceRow(spaces, "beta-two");
    await expect(two.locator('[data-slot="space-branch"]')).toHaveText("main · 2 个 worktree");
    await expect(two.locator('[data-slot="space-behind"]')).toHaveText("↓1");
    // Web 一页只开一台电脑：没有「全部电脑」筛选。
    await expect(page.getByRole("button", { name: "按电脑筛选" })).toHaveCount(0);
    await page.screenshot({ path: join(evidence, "web-space-repository.png") });

    // 新建终端：在 beta 的 worktree feat/x 里开 shell，core 里核对 cwd。
    await page
      .getByRole("region", { name: "标签栏" })
      .getByRole("button", { name: "新建终端" })
      .click();
    const dialog = page.getByRole("dialog", { name: "新建终端" });
    await dialog.getByRole("button", { name: "在哪里" }).click();
    await page
      .getByRole("menuitemradio", { name: /beta-feat/ })
      .first()
      .click();
    await expect(dialog.getByRole("button", { name: "在哪里" })).toContainText("feat/x");
    await dialog.getByRole("radio", { name: /shell/ }).click();
    await dialog.getByLabel("任务名").fill("wt-task");
    await dialog.getByRole("button", { name: /创建/ }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByRole("tablist", { name: "标签" }).getByRole("tab", { name: "wt-task" }),
    ).toHaveAttribute("aria-selected", "true", { timeout: 20_000 });
    const layout = (await layoutRpc(core.socket, "doc.get")).result as {
      value: {
        spaces: {
          id: string;
          tabs: { name: string; root: { children: { content: { terminal: string } }[] } }[];
        }[];
      };
    };
    const tab = layout.value.spaces
      .find(({ id }) => id === "sp-beta")
      ?.tabs.find(({ name }) => name === "wt-task");
    const address = tab?.root.children[0]?.content.terminal;
    expect(address).toMatch(/^t\d+$/);
    const facts = JSON.parse(
      execFileSync(hc!, ["get", address!, "--json"], {
        env: { PATH: process.env.PATH ?? "", HOME: coreRoot, HC_SOCKET: core.socket },
        encoding: "utf8",
      }),
    ) as { cwd: string };
    expect(facts.cwd).toBe(join(coreRoot, "beta-feat"));
    await page.screenshot({ path: join(evidence, "web-new-terminal-worktree.png") });
  });
});

test.describe("桌面汇总账号下的电脑", () => {
  let site: AccountSite | undefined;
  let root: string | undefined;
  let app: ElectronApplication | undefined;
  let companion: ReturnType<typeof runCompanion> | undefined;
  const cores: ReturnType<typeof isolatedCore>[] = [];

  test.afterEach(async () => {
    await app?.close();
    await companion?.stop();
    await site?.dispose();
    for (const core of cores.splice(0)) core.stop();
    if (root) rmSync(root, { recursive: true, force: true });
    app = undefined;
    companion = undefined;
    site = undefined;
    root = undefined;
  });

  const group = (sidebar: Locator, index: number) =>
    sidebar.locator('[data-slot="computer-spaces"]').nth(index);

  test("两台电脑挂同一账号：侧栏两组各自的 Space、分支和 Inbox，筛选只看一台，远端掉线显示离线点", async ({
    page,
  }) => {
    test.skip(
      process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
      "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
    );
    test.setTimeout(240_000);
    root = realpathSync(mkdtempSync("/tmp/sigo-cross-desktop-"));
    const evidence = process.env.SIGO_EVIDENCE_DIR ?? root;

    // 本机（桌面）：一个 core，Space「alpha」里有一个等你处理的 agent。
    const localRoot = join(root, "local");
    mkdirSync(join(localRoot, "herdr-core"), { recursive: true, mode: 0o700 });
    const local = isolatedCore(
      join(localRoot, "core"),
      join(localRoot, "herdr-core", "default.sock"),
    );
    cores.push(local);
    local.start();
    const alphaAgent = local.run("alpha-agent", localRoot, ...blockedAgent());
    await writeSpaces(local.socket, [space("sp-alpha", "alpha", alphaAgent)]);

    // 另一台电脑：独立的状态目录与 core，`sigo login` 挂到同一个 GitHub 账号，Companion 常驻。
    const remoteRoot = join(root, "remote");
    const remote = isolatedCore(join(remoteRoot, "core"), join(remoteRoot, "core", "core.sock"));
    cores.push(remote);
    const repo = makeRepository(remote, join(remoteRoot, "core"), "beta");
    remote.start();
    const betaAgent = remote.run("beta-agent", repo, ...blockedAgent());
    await writeSpaces(remote.socket, [space("sp-beta", "beta", betaAgent)]);

    const github = fakeGitHub();
    site = await startAccountSite({ github });
    const { service } = site;
    await routeGitHub(page, github);
    const remoteEnv: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: remoteRoot,
      SIGO_STATE_DIR: join(remoteRoot, "state"),
      SIGO_SERVICE_ORIGIN: service.origin.origin,
      HC_SOCKET: remote.socket,
      SIGO_CORE_SOCKETS: "[]",
      SIGO_PORT: "0",
    };
    delete remoteEnv.SIGO_RELAY_ORIGIN;
    const login = runLogin(remoteEnv);
    await page.goto((await login.verification).href);
    await page.getByRole("button", { name: "使用 GitHub 继续" }).click();
    await page.getByRole("button", { name: "确认登录" }).click();
    const linked = await login.exit;
    expect(linked.code, linked.output).toBe(0);
    // 两台电脑在同一台测试机上，主机名相同：把另一台在账号里的名字改掉，组头和筛选里才分得清。
    await (
      await site.service.d1()
    )
      .prepare("UPDATE environment_links SET name = 'vps-tokyo'")
      .run();
    companion = runCompanion(remoteEnv);
    await companion.origin;

    // 桌面未登录：只有本机一组，没有「全部电脑」筛选。
    app = await launchDesktop(localRoot, service.origin);
    const window = await app.firstWindow({ timeout: 10_000 });
    const spaces = window.locator('[data-slot="sidebar-spaces"]');
    await expect(spaceRow(spaces, "alpha")).toBeVisible({ timeout: 20_000 });
    await expect(spaces.locator('[data-slot="computer-spaces"]')).toHaveCount(1);
    await expect(window.getByRole("button", { name: "按电脑筛选" })).toHaveCount(0);
    await window.screenshot({ path: join(evidence, "cross-computer-signed-out.png") });

    // 登录同一账号：侧栏两组，本机在前；远端组头是账号里的名字和在线点，Space 带分支和 worktree 数。
    await signInDesktop(app, window, service, github);
    await expect(window.getByRole("region", { name: "账号" })).toContainText("Ada Lovelace");
    await window.goto(new URL("/", window.url()).href);
    await expect(spaces.locator('[data-slot="computer-spaces"]')).toHaveCount(2, {
      timeout: 30_000,
    });
    const home = group(spaces, 0);
    const tokyo = group(spaces, 1);
    await expect(tokyo).toHaveAttribute("aria-label", "vps-tokyo");
    await expect(spaceRow(home, "alpha")).toBeVisible();
    await expect(spaceRow(home, "beta")).toHaveCount(0);
    await expect(tokyo.locator('[data-slot="status-dot"]').first()).toHaveAttribute(
      "title",
      "在线",
      { timeout: 30_000 },
    );
    await expect(spaceRow(tokyo, "beta").locator('[data-slot="space-branch"]')).toHaveText(
      "main · 2 个 worktree",
      { timeout: 30_000 },
    );
    await expect(spaceRow(tokyo, "alpha")).toHaveCount(0);
    // Inbox 汇总两台电脑的 agent：副标题是各自的 Space 名。
    const inbox = window.locator('[data-slot="sidebar-inbox"]');
    const agentRow = (title: string) =>
      inbox.locator('[data-slot="inbox-row"]').filter({ hasText: title });
    await expect(agentRow("alpha-agent")).toBeVisible({ timeout: 30_000 });
    await expect(agentRow("beta-agent")).toBeVisible({ timeout: 30_000 });
    await expect(agentRow("beta-agent").locator('[data-slot="inbox-space"]')).toHaveText("beta");
    await expect(agentRow("alpha-agent").locator('[data-slot="inbox-space"]')).toHaveText("alpha");
    await window.screenshot({ path: join(evidence, "cross-computer-all.png") });

    // 筛到 vps-tokyo：Inbox 和 Spaces 只剩那台；⌘K 的范围标签写电脑名，只搜得到那台的 Space。
    const filter = window.getByRole("button", { name: "按电脑筛选" });
    await expect(filter).toHaveText("全部电脑");
    await filter.click();
    await window.getByRole("menuitemradio", { name: "vps-tokyo" }).click();
    await expect(filter).toHaveText("vps-tokyo");
    await expect(spaces.locator('[data-slot="computer-spaces"]')).toHaveCount(1);
    await expect(spaceRow(spaces, "beta")).toBeVisible();
    await expect(spaceRow(spaces, "alpha")).toHaveCount(0);
    await expect(agentRow("beta-agent")).toBeVisible();
    await expect(agentRow("alpha-agent")).toHaveCount(0);
    await window.screenshot({ path: join(evidence, "cross-computer-filtered.png") });
    await nativeKey(app, "K", ["meta"]);
    const palette = window.getByRole("dialog", { name: "命令面板" });
    await expect(palette.locator('[data-slot="palette-scope"]')).toHaveText("vps-tokyo");
    await expect(palette.getByRole("option", { name: /beta/ }).first()).toBeVisible();
    await expect(palette.getByRole("option", { name: /alpha/ })).toHaveCount(0);
    await window.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    // 筛选按设备记住：重新载入后仍是 vps-tokyo。
    await window.reload();
    await expect(window.getByRole("button", { name: "按电脑筛选" })).toHaveText("vps-tokyo", {
      timeout: 20_000,
    });
    await window.getByRole("button", { name: "按电脑筛选" }).click();
    await window.getByRole("menuitemradio", { name: "全部电脑" }).click();
    await expect(spaces.locator('[data-slot="computer-spaces"]')).toHaveCount(2, {
      timeout: 20_000,
    });

    // 打开远端的 Space：主区换到那台电脑（经主进程和中继查看），窗格里是 beta-agent 的终端。
    await spaceRow(group(spaces, 1), "beta").click();
    await expect(window).toHaveURL(/computer=/, { timeout: 20_000 });
    const pane = window.locator('[data-slot="pane-frame"]').first();
    await expect(pane).toContainText("beta-agent", { timeout: 30_000 });
    await expect(spaceRow(group(spaces, 1), "beta")).toHaveAttribute("aria-pressed", "true");

    // 远端掉线：组头换成离线点，已读到的 Space 仍然列出；主区窗格保留最后一帧并显示失联条。
    await companion.stop();
    await expect(group(spaces, 1).locator('[data-slot="status-dot"]').first()).toHaveAttribute(
      "title",
      "离线",
      { timeout: 45_000 },
    );
    await expect(spaceRow(group(spaces, 1), "beta")).toBeVisible();
    await expect(window.locator('[data-slot="pane-lost-bar"]')).toContainText(
      /vps-tokyo (刚刚失联|失联 \d+ 分钟) · 这是失联前的画面/,
      { timeout: 45_000 },
    );
    await window.screenshot({ path: join(evidence, "cross-computer-offline.png") });
  });
});
