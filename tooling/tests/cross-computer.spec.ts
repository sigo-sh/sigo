import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type ElectronApplication, type Locator, type Page } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { routeGitHub, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { runCompanion, runDevices, runLogin } from "./companion-fixture.ts";
import { cleanUp, layoutRpc, readProbe } from "./core-fixture.ts";
import { launchDesktop, signInDesktop } from "./desktop-fixture.ts";
import { nativeKey } from "./desktop-keyboard.ts";
import {
  createDevice,
  environmentRequest,
  proveDevice,
  proveGrant,
  randomToken,
  type TestDevice,
} from "./environment-client.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { installScreenTakeGate } from "./screen-take-gate.ts";
import { captureWorkbench, classifyWorkbench } from "./space-switch-frames.ts";
import { referenceFrame } from "./space-switch-timing.ts";

// F6b（SIGO-114）：对另一台电脑新建 Space 和终端。布局 intent 经中继的端到端加密隧道发给那台电脑，
// 由它的 Access 校验本设备受信后执行；未受信、待批准、已撤销的设备一律被拒，core 上不多出终端。
// F6a（SIGO-112）：跨电脑只读汇总。Companion 和桌面主进程用同一个仓库投影组件，布局读取经中继只发给受信设备；
// 桌面登录账号后由渲染进程经 Web 的中继客户端（SIGO-167）读账号下其他电脑的目录、布局（含仓库投影）和 Inbox，侧栏按电脑分组，
// 「全部电脑」筛选让 Inbox、Spaces 和 ⌘K 只看一台。期望值来自独立来源：测试自己用 git 造仓库、
// 用 hc 起终端并上报 agent 状态、直接写 core 的布局文档。隔离真实 core（临时 HOME/XDG、显式 socket），结束时停掉。

const hc = process.env.SIGO_TEST_HC;
const probeScript = fileURLToPath(
  new URL("../../docs/prototypes/dual-viewer/probe.py", import.meta.url),
);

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
    /** core 上全部终端（含已结束）的地址。 */
    terminals() {
      const listed = JSON.parse(exec(hc!, ["ls", "--all", "--json"])) as {
        terminals: { address: string }[];
      };
      return listed.terminals.map(({ address }) => address).sort();
    },
    get(address: string) {
      return JSON.parse(exec(hc!, ["get", address, "--json"])) as { cwd: string };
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

function space(id: string, name: string, terminal: string, second?: string) {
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
          children: [
            { id: `p-${id}`, type: "block", content: { terminal } },
            ...(second ? [{ id: `side-${id}`, type: "block", content: { terminal: second } }] : []),
          ],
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

/** 桌面根路径打开本机自己的环境工作台 `/computers/<本机环境 id>`；返回这个路径。 */
async function localWorkbench(window: Page) {
  await expect(window).toHaveURL(/\/computers\/[0-9a-f-]{36}(\?|$)/, { timeout: 20_000 });
  return new URL(window.url()).pathname;
}

/** 主区换到了账号下另一台电脑：同一种地址结构，环境 id 不是本机。 */
function isOtherComputer(url: URL, localPath: string) {
  return /^\/computers\/[0-9a-f-]{36}$/.test(url.pathname) && url.pathname !== localPath;
}

const spaceRow = (scope: Locator, name: string) =>
  scope.locator('[data-slot="space-row"]').filter({ hasText: name });

test.describe("经中继读另一台电脑的布局", () => {
  let linked: LinkedEnvironment | undefined;
  let core: ReturnType<typeof isolatedCore> | undefined;
  let root: string | undefined;

  test.afterEach(async () => {
    // 逐步收尾：前一步抛错也要停 core、删目录。
    await cleanUp(
      () => linked?.dispose(),
      () => core?.stop(),
      () => root && rmSync(root, { recursive: true, force: true }),
    );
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

type LayoutDocument = {
  value: {
    spaces: {
      id: string;
      name: string;
      tabs: { name: string; root: { children: { content?: { terminal: string } }[] } }[];
    }[];
  };
};

async function readCoreLayout(socket: string) {
  return (await layoutRpc(socket, "doc.get")).result as LayoutDocument & { version: number };
}

/** 设备名在 `sigo devices` 列表里的短 id。 */
function deviceId(env: NodeJS.ProcessEnv, name: string) {
  const listed = runDevices(env).output;
  const match = new RegExp(`^\\s*([0-9a-f]{12})\\s+${name}\\s`, "m").exec(listed);
  if (!match?.[1]) throw new Error(listed);
  return match[1];
}

test.describe("经中继对另一台电脑新建 Space 和终端", () => {
  let linked: LinkedEnvironment | undefined;
  let core: ReturnType<typeof isolatedCore> | undefined;
  let root: string | undefined;

  test.afterEach(async () => {
    // 逐步收尾：前一步抛错也要停 core、删目录。
    await cleanUp(
      () => linked?.dispose(),
      () => core?.stop(),
      () => root && rmSync(root, { recursive: true, force: true }),
    );
    linked = undefined;
    core = undefined;
    root = undefined;
  });

  test("受信设备新建 Space 和终端成功；未受信、待批准、已撤销的设备被拒，core 上没有新终端", async ({
    browser,
  }) => {
    test.skip(!hc, "需要隔离测试用的 hc。");
    test.setTimeout(150_000);
    root = realpathSync(mkdtempSync("/tmp/sigo-cross-create-"));
    const coreRoot = join(root, "core");
    core = isolatedCore(coreRoot, join(coreRoot, "core.sock"));
    const repo = makeRepository(core, coreRoot, "beta");
    core.start();
    const first = core.run("beta-shell", repo, "/bin/sh");
    await writeSpaces(core.socket, [space("sp-beta", "beta", first)]);
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socket });
    const { target, env } = linked;

    // 所有请求都走 environmentRequest：经中继的端到端加密隧道（中继只转密文），与 Web、桌面主进程同一条路。
    const trusted = await createDevice();
    const session = await linked.trust(trusted, { name: "MacBook Pro", kind: "computer" });
    const directory = await environmentRequest(
      target,
      "/api/terminals",
      await proveDevice(target, trusted, "directory", session),
      session,
    );
    expect(directory.status).toBe(200);
    const coreId = (directory.body as { cores: { coreId: string }[] }).cores[0]?.coreId;
    if (!coreId) throw new Error("Missing core.");

    const edit = async (
      device: TestDevice,
      token: string | null,
      intent: object,
      proof?: object,
    ) => {
      const { version } = await readCoreLayout(core!.socket);
      return environmentRequest(
        target,
        "/api/layout/edit",
        {
          ...(proof ?? (await proveDevice(target, device, "layout-edit", token))),
          coreId,
          version,
          intent,
        },
        token,
      );
    };
    const createSpace = (name: string) => ({
      kind: "create-terminal",
      id: crypto.randomUUID(),
      placement: { kind: "space", name },
      run: { kind: "shell" },
      worktree: null,
    });

    // 受信设备：新建 Space「gamma」（第一个窗格是主目录里的新终端），再在 beta 的 feat/x 工作树里开新标签。
    const created = await edit(trusted, session, createSpace("gamma"));
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    const afterSpace = await readCoreLayout(core.socket);
    const gamma = afterSpace.value.spaces.find(({ name }) => name === "gamma");
    const gammaTerminal = gamma?.tabs[0]?.root.children[0]?.content?.terminal;
    expect(gammaTerminal).toMatch(/^t\d+$/);
    expect(core.terminals()).toContain(gammaTerminal);
    // 新 Space 没有所在仓库：终端开在环境用户的主目录（Companion 的 HOME）。
    expect(core.get(gammaTerminal!).cwd).toBe(root);

    const worktree = join(coreRoot, "beta-feat");
    const tab = await edit(trusted, session, {
      kind: "create-terminal",
      id: crypto.randomUUID(),
      placement: { kind: "tab", spaceId: "sp-beta" },
      run: { kind: "command", command: "/bin/sh" },
      worktree,
      name: "remote-task",
    });
    expect(tab.status, JSON.stringify(tab.body)).toBe(200);
    const remoteTask = (await readCoreLayout(core.socket)).value.spaces
      .find(({ id }) => id === "sp-beta")
      ?.tabs.find(({ name }) => name === "remote-task")?.root.children[0]?.content?.terminal;
    expect(remoteTask).toMatch(/^t\d+$/);
    expect(core.get(remoteTask!).cwd).toBe(worktree);

    const terminals = core.terminals();
    const layout = await readCoreLayout(core.socket);
    const unchanged = async () => {
      expect(core!.terminals()).toEqual(terminals);
      expect((await readCoreLayout(core!.socket)).value).toEqual(layout.value);
    };

    // 未受信设备没有 AccessSession：自签证明也被拒。
    const stranger = await createDevice();
    const anonymous = await edit(
      stranger,
      null,
      createSpace("stranger"),
      await stranger.prove("layout-edit", randomToken()),
    );
    expect(anonymous.status).toBe(401);
    expect(anonymous.body).toEqual({ error: "session_required" });
    // 借用受信设备的会话、用自己的钥签名：证明对不上。
    const borrowed = await edit(stranger, session, createSpace("borrowed"));
    expect(borrowed.status).toBe(403);
    expect(borrowed.body).toEqual({ error: "invalid_proof" });
    await unchanged();

    // 「新设备需批准」开启后，账号代签的 grant 只换来待批准的会话：拿不到挑战，也新建不了。
    expect(runDevices(env, "approval", "on").code).toBe(0);
    const waiting = await createDevice();
    const grant = await linked.site.service.fetch(
      `/v1/account/environments/${target.environmentId}/grant`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${linked.owner.sessionToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ key: waiting.key }),
      },
    );
    expect(grant.status).toBe(200);
    const pending = await environmentRequest(target, "/api/grant", {
      ...(await proveGrant(target, waiting)),
      grant: ((await grant.json()) as { grant: string }).grant,
      device: { name: "Waiting", kind: "computer" },
    });
    expect(pending.status).toBe(202);
    const pendingSession = pending.session ?? null;
    expect(pendingSession).toEqual(expect.any(String));
    const challenge = await environmentRequest(
      target,
      "/api/challenge",
      { purpose: "layout-edit" },
      pendingSession,
    );
    expect(challenge.status).toBe(401);
    const unapproved = await edit(
      waiting,
      pendingSession,
      createSpace("waiting"),
      await waiting.prove("layout-edit", randomToken()),
    );
    expect(unapproved.status).toBe(401);
    await unchanged();

    // 在那台电脑上撤销受信设备：它原来的会话随之失效，再新建被拒。
    expect(runDevices(env, "revoke", deviceId(env, "MacBook Pro")).code).toBe(0);
    const revoked = await edit(
      trusted,
      session,
      createSpace("revoked"),
      await trusted.prove("layout-edit", randomToken()),
    );
    expect(revoked.status).toBe(401);
    await unchanged();
  });
});

test.describe("Web 经 Companion 的仓库投影", () => {
  let linked: LinkedEnvironment | undefined;
  let core: ReturnType<typeof isolatedCore> | undefined;
  let root: string | undefined;

  test.afterEach(async () => {
    // 逐步收尾：前一步抛错也要停 core、删目录。
    await cleanUp(
      () => linked?.dispose(),
      () => core?.stop(),
      () => root && rmSync(root, { recursive: true, force: true }),
    );
    linked = undefined;
    core = undefined;
    root = undefined;
  });

  test("Web：Space 行显示分支和 ↓N，新建终端可以选 worktree", async ({ page, browser }) => {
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

    // 两个 Space 都落在主检出：各写分支和 ↓N；磁盘上有工作树但没有 Space，不再画子行（SIGO-198）。
    const spaces = page.locator('[data-slot="sidebar-spaces"]');
    const current = spaceRow(spaces, "beta").first();
    await expect(current.locator('[data-slot="space-branch"]')).toHaveText("main", {
      timeout: 30_000,
    });
    await expect(current.locator('[data-slot="space-behind"]')).toHaveText("↓1");
    await expect(spaces.locator('[data-slot="worktree-row"]')).toHaveCount(0);
    const two = spaceRow(spaces, "beta-two");
    await expect(two.locator('[data-slot="space-branch"]')).toHaveText("main");
    await expect(two.locator('[data-slot="space-behind"]')).toHaveText("↓1");
    // Web 一页只开一台电脑：没有「全部电脑」筛选。
    await expect(page.getByRole("button", { name: "Filter by computer" })).toHaveCount(0);
    // G7（SIGO-115）状态栏：一页一台电脑在线，焦点终端在主工作树 beta 的 main 上。
    const status = page.getByRole("contentinfo", { name: "Status bar" });
    await expect(status.locator('[data-slot="status-online"]')).toHaveText("1 computer online");
    await expect(status.locator('[data-slot="status-branch"]')).toHaveText("beta · main");
    await page.screenshot({ path: join(evidence, "web-space-repository.png") });

    // 新建终端：在 beta 的 worktree feat/x 里开 shell，core 里核对 cwd。
    await page
      .getByRole("region", { name: "Tab bar" })
      .getByRole("button", { name: "New terminal" })
      .click();
    const dialog = page.getByRole("dialog", { name: "New terminal" });
    await dialog.getByRole("button", { name: "Where" }).click();
    await page
      .getByRole("menuitemradio", { name: /beta-feat/ })
      .first()
      .click();
    await expect(dialog.getByRole("button", { name: "Where" })).toContainText("feat/x");
    await dialog.getByRole("radio", { name: /shell/ }).click();
    await dialog.getByLabel("Task name").fill("wt-task");
    await dialog.getByRole("button", { name: /Create/ }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByRole("tablist", { name: "Tabs" }).getByRole("tab", { name: "wt-task" }),
    ).toHaveAttribute("aria-selected", "true", { timeout: 20_000 });
    // 焦点落到新终端：状态栏的分支换成它所在的工作树 beta-feat 的 feat/x。
    await expect(status.locator('[data-slot="status-branch"]')).toHaveText("beta-feat · feat/x", {
      timeout: 20_000,
    });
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
    // 逐步收尾：前一步抛错也要停 Companion、core、删目录。
    await cleanUp(
      () => app?.close(),
      () => companion?.stop(),
      () => site?.dispose(),
      ...cores.splice(0).map((core) => () => core.stop()),
      () => root && rmSync(root, { recursive: true, force: true }),
    );
    app = undefined;
    companion = undefined;
    site = undefined;
    root = undefined;
  });

  const group = (sidebar: Locator, index: number) =>
    sidebar.locator('[data-slot="computer-spaces"]').nth(index);

  /**
   * 两台电脑挂同一 GitHub 账号：本机（桌面）一个 core，Space「alpha」里有等你处理的 agent；另一台电脑独立的状态目录与
   * core，仓库 beta 的 Space「beta」里有 agent，`sigo login` 挂到同一账号后 Companion 常驻。`approval` 时那台电脑先开
   * 「新设备需批准」。
   */
  async function twoComputers(
    page: Page,
    options: { approval?: boolean; probes?: boolean; tabHistory?: boolean } = {},
  ) {
    root = realpathSync(mkdtempSync("/tmp/sigo-cross-desktop-"));
    const evidence = process.env.SIGO_EVIDENCE_DIR ?? root;

    const localRoot = join(root, "local");
    mkdirSync(join(localRoot, "herdr-core"), { recursive: true, mode: 0o700 });
    const local = isolatedCore(
      join(localRoot, "core"),
      join(localRoot, "herdr-core", "default.sock"),
    );
    cores.push(local);
    local.start();
    const agent = (base: string, index: number) =>
      options.probes
        ? [
            "/bin/sh",
            "-c",
            "printf '\\033]7501;state=blocked:kind=question\\033\\\\'; exec python3 -u \"$@\"",
            "probe",
            probeScript,
            join(base, index % 2 === 0 ? "scene.sock" : "scene-side.sock"),
            "scene",
            String(index),
          ]
        : blockedAgent();
    const alphaAgent = local.run("alpha-agent", localRoot, ...agent(localRoot, 0));
    const side = options.probes
      ? local.run("alpha-side", localRoot, ...agent(localRoot, 1))
      : undefined;
    const alpha = space("sp-alpha", "alpha", alphaAgent, side);
    if (options.tabHistory && side) {
      alpha.tabs.push({ ...space("alpha-second", "alpha", side).tabs[0]!, name: "第二标签" });
    }
    await writeSpaces(local.socket, [
      alpha,
      ...(options.tabHistory ? [space("sp-other", "other", alphaAgent)] : []),
    ]);

    const remoteRoot = join(root, "remote");
    const remoteCore = isolatedCore(
      join(remoteRoot, "core"),
      join(remoteRoot, "core", "core.sock"),
    );
    cores.push(remoteCore);
    const repo = makeRepository(remoteCore, join(remoteRoot, "core"), "beta");
    remoteCore.start();
    const betaAgent = remoteCore.run("beta-agent", repo, ...agent(remoteRoot, 4));
    await writeSpaces(remoteCore.socket, [
      space(
        "sp-beta",
        "beta",
        betaAgent,
        options.probes ? remoteCore.run("beta-side", repo, ...agent(remoteRoot, 5)) : undefined,
      ),
    ]);

    const github = fakeGitHub();
    site = await startAccountSite({ github });
    const { service } = site;
    await routeGitHub(page, github);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: remoteRoot,
      SIGO_STATE_DIR: join(remoteRoot, "state"),
      SIGO_SERVICE_ORIGIN: service.origin.origin,
      HC_SOCKET: remoteCore.socket,
      SIGO_CORE_SOCKETS: "[]",
      SIGO_PORT: "0",
    };
    delete env.SIGO_RELAY_ORIGIN;
    const login = runLogin(env);
    await page.goto((await login.verification).href);
    await page.getByRole("button", { name: "Continue with GitHub" }).click();
    await page.getByRole("button", { name: "Confirm sign-in" }).click();
    const linked = await login.exit;
    expect(linked.code, linked.output).toBe(0);
    // 两台电脑在同一台测试机上，主机名相同：把另一台在账号里的名字改掉，组头和筛选里才分得清。
    await (
      await site.service.d1()
    )
      .prepare("UPDATE environment_links SET name = 'vps-tokyo'")
      .run();
    if (options.approval) expect(runDevices(env, "approval", "on").code).toBe(0);
    companion = runCompanion(env);
    await companion.origin;
    return {
      localRoot,
      local,
      remote: { core: remoteCore, root: remoteRoot, repo, env },
      service,
      github,
      evidence,
    };
  }

  let browserLocal: LocalEnvironment | undefined;
  test.afterEach(async () => {
    await browserLocal?.dispose();
    browserLocal = undefined;
  });
  async function openBrowser(page: Page, localRoot: string, coreSocket: string, service: URL) {
    browserLocal = await startLocalEnvironment({
      root: localRoot,
      coreSocket,
      env: { SIGO_SERVICE_ORIGIN: service.origin },
    });
    await browserLocal.signIn(page);
    const url = new URL(browserLocal.href);
    url.searchParams.set("service", service.origin);
    await page.goto(url.href);
    await page.getByRole("link", { name: /Account and devices/ }).click();
    await page.getByRole("button", { name: "Continue with GitHub" }).click();
    await expect(page.getByRole("heading", { name: "Account and devices" })).toBeVisible({
      timeout: 20_000,
    });
    await page.goto(url.href);
  }

  /** 本组明确测首次建通道的冷切，先用现有保留模式关闭空闲预热。 */
  async function coldScene(page: Page) {
    await page.addInitScript(() => localStorage.setItem("sigo:debug:tab-retention", "recent"));
  }

  /** 暂缓远程终端 Worker 建立通道。放开后，画面仍经真实中继从隔离 PTY 到达。 */
  function pauseRemoteScreen(coreId?: string) {
    Reflect.deleteProperty(window, "resumeTargetScreen");
    const original = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (
      data,
      options?: Transferable[] | StructuredSerializeOptions,
    ) {
      if (
        coreId
          ? data?.kind === "subscribe" && data.coreId === coreId
          : data?.sigo === "screen-open" && data.transport?.via === "relay"
      ) {
        Worker.prototype.postMessage = original;
        Reflect.set(window, "resumeTargetScreen", () =>
          Reflect.apply(original, this, [data, options]),
        );
        return;
      }
      Reflect.apply(original, this, [data, options]);
    };
  }
  async function holdRemoteScreen(page: Page, coreId?: string) {
    await page.evaluate(pauseRemoteScreen, coreId);
    return {
      wait: () =>
        expect
          .poll(() => page.evaluate(() => typeof Reflect.get(window, "resumeTargetScreen")))
          .toBe("function"),
      release: () => page.evaluate(() => Reflect.get(window, "resumeTargetScreen")()),
    };
  }

  for (const entry of ["Web Inbox", "桌面 Inbox", "Web Spaces", "Web 命令面板"]) {
    const desktop = entry === "桌面 Inbox";
    test(`${entry} 冷切跨电脑时完整保留旧场景，观察目标后同帧发布并交付首键${desktop ? " @desktop" : ""}`, async ({
      page,
    }, info) => {
      test.skip(
        !hc || (desktop && process.env.SIGO_TEST_DESKTOP !== "1"),
        "需要隔离 core；桌面需要 Electron",
      );
      test.setTimeout(120_000);
      const { local, localRoot, remote, service, github } = await twoComputers(page, {
        probes: true,
      });
      let window = page;
      if (desktop) {
        app = await launchDesktop(localRoot, service.origin);
        window = await app.firstWindow();
        await coldScene(window);
        await signInDesktop(app, window, service, github);
        await window.goto(new URL("/", window.url()).href);
      } else {
        await coldScene(page);
        await openBrowser(page, localRoot, local.socket, service.origin);
      }
      const target =
        entry === "Web Spaces"
          ? spaceRow(window.locator('[data-slot="sidebar-spaces"]'), "beta")
          : window.locator('[data-slot="inbox-row"]').filter({ hasText: "beta-agent" });
      await expect(target).toBeVisible({ timeout: 30_000 });
      const title = window
        .getByRole("region", { name: "Tab bar" })
        .locator('[data-slot="space-breadcrumb"]');
      await expect(title).toContainText("alpha");
      const area = await window.locator(".terminal-viewport:visible").first().boundingBox();
      const sideArea = await window
        .getByRole("region", { name: "Terminal screen" })
        .nth(1)
        .boundingBox();
      const heading = await title.boundingBox();
      if (!area || !sideArea || !heading) throw new Error("缺少源窗格和标题");
      const localSocket = join(localRoot, "scene.sock");
      const targetSocket = join(remote.root, "scene.sock");
      const listed = runDevices(remote.env);
      for (const [, id] of listed.output.matchAll(
        /^\s*([0-9a-f]{12})\s.*New device, unconfirmed$/gm,
      )) {
        if (id) expect(runDevices(remote.env, "confirm", id).code).toBe(0);
      }
      const initial = await readProbe(targetSocket);
      const before = await referenceFrame(window);
      const gate = await holdRemoteScreen(window);
      const paletteEntry = entry === "Web 命令面板";
      if (paletteEntry) {
        await window.getByRole("textbox", { name: "Terminal input" }).first().focus();
        await window.keyboard.press(
          (await window.evaluate(() => /Mac/.test(navigator.userAgent)))
            ? "Meta+k"
            : "Control+Shift+k",
        );
        const palette = window.getByRole("dialog", { name: "Command palette" });
        await palette.getByRole("combobox").fill("beta");
        await window.keyboard.press("End");
        await expect(palette.locator('[aria-selected="true"]')).toHaveAttribute(
          "data-value",
          /space:.*sp-beta/,
        );
      }
      const triggerEvent = paletteEntry ? "keydown" : "click";
      await window.evaluate((triggerEvent) => {
        document.addEventListener(
          triggerEvent,
          () => {
            document.documentElement.dataset.inboxClick = String(
              performance.timeOrigin + performance.now(),
            );
            requestAnimationFrame(() => {
              document.documentElement.dataset.inboxFeedback = document.body.innerText.includes(
                "Opening",
              )
                ? String(performance.timeOrigin + performance.now())
                : "缺失";
            });
          },
          { capture: true, once: true },
        );
      }, triggerEvent);
      const oldInput = window.getByRole("textbox", { name: "Terminal input" }).first();
      if (!paletteEntry)
        await oldInput.evaluate((el) => {
          el.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
          el.dispatchEvent(new CompositionEvent("compositionupdate", { data: "旧" }));
          document.addEventListener(
            "click",
            () => {
              const data = new DataTransfer();
              data.setData("text/plain", "old");
              el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData: data }));
              el.dispatchEvent(
                new CompositionEvent("compositionend", { bubbles: true, data: "旧" }),
              );
            },
            { once: true },
          );
        });
      const beforeAction = paletteEntry ? undefined : await captureWorkbench(window);
      if (paletteEntry) await window.keyboard.press("Enter");
      else await target.click();
      await expect(window.getByText(/Opening/).first()).toBeVisible();
      await expect(title).toContainText("alpha");
      await gate.wait();
      const stop = beforeAction ?? (await captureWorkbench(window));
      expect((await readProbe(targetSocket)).grid).toEqual(initial.grid);
      await window.keyboard.press("x");
      expect((await readProbe(localSocket)).keys).toBe("");
      expect((await readProbe(targetSocket)).keys).toBe("");
      await gate.release();
      await expect(title).toContainText("beta", { timeout: 20_000 });
      await expect(window.getByRole("textbox", { name: "Terminal input" }).first()).toBeFocused();
      await window.keyboard.press("y");
      await expect.poll(async () => (await readProbe(targetSocket)).keys).toBe("79");
      const firstKey = (await readProbe(targetSocket)).firstKeyAt;
      expect(firstKey).toBeDefined();
      expect((await readProbe(localSocket)).keys).toBe("");
      expect((await readProbe(targetSocket)).grid).not.toEqual(initial.grid);
      const final = await referenceFrame(window);
      const frames = await stop();
      const classify = classifyWorkbench(
        before,
        final,
        {
          标题: heading,
          副窗格色标: {
            ...sideArea,
            width: Math.min(180, sideArea.width),
            height: Math.min(110, sideArea.height),
          },
          色标: { ...area, width: Math.min(180, area.width), height: Math.min(110, area.height) },
        },
        [],
      );
      const samples = frames.map(({ png, time }, i) => {
        writeFileSync(info.outputPath(`frame-${i}.png`), png);
        return { at: time * 1000, regions: classify(png) };
      });
      const times = await window.locator("html").evaluate((el) => ({
        click: Number(el.dataset.inboxClick),
        feedback: Number(el.dataset.inboxFeedback),
      }));
      const ready = samples.find((frame) => frame.regions["色标"] === "目标");
      writeFileSync(
        info.outputPath("timings.json"),
        JSON.stringify(
          {
            ...times,
            ready: ready?.at,
            firstKey,
            samples,
            initial,
            final: await readProbe(targetSocket),
          },
          null,
          2,
        ),
      );
      expect(Number.isFinite(times.feedback)).toBe(true);
      expect(ready).toBeDefined();
      for (const sample of samples) {
        expect(Object.values(sample.regions)).not.toContain("缺失");
        expect(sample.regions["色标"]).toBe(sample.regions["标题"]);
        expect(sample.regions["副窗格色标"]).toBe(sample.regions["标题"]);
      }
      await window.locator('[data-slot="inbox-row"]').filter({ hasText: "alpha-agent" }).click();
      await expect(title).toContainText("alpha");
      await expect(window.getByRole("textbox", { name: "Terminal input" }).first()).toBeFocused();
      await window.keyboard.press("z");
      await expect.poll(async () => (await readProbe(localSocket)).keys).toBe("7a");
    });
  }

  test("Space 返回实际发布的第二个标签，跨电脑历史复用保留槽并恢复同一真实 PTY", async ({
    page,
  }) => {
    test.skip(!hc, "需要隔离 core");
    test.setTimeout(90_000);
    const { local, localRoot, service } = await twoComputers(page, {
      probes: true,
      tabHistory: true,
    });
    await openBrowser(page, localRoot, local.socket, service.origin);
    const active = page.locator('[data-scene-role="active"]');
    const rows = page.locator('[data-slot="sidebar-spaces"]');
    const settled = async (tab: string) => {
      await expect(active.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
      await expect(page.locator("[data-scene-handoff], [data-scene-sizing]")).toHaveCount(0);
    };
    await active.getByRole("tab", { name: "第二标签" }).click();
    await settled("第二标签");
    await spaceRow(rows, "other").click();
    await settled("Main");
    await spaceRow(rows, "alpha").click();
    await settled("第二标签");
    // ADR-0028：地址跟在画面上屏之后写。
    await expect.poll(() => page.evaluate(() => history.state.tabId)).toBe("tb-alpha-second");
    const slot = await active.elementHandle();
    if (!slot) throw new Error("缺少来源电脑的槽");
    const shown = active.locator(".workspace-tree:not([hidden]) .terminal-viewport");
    const viewport = await shown.elementHandle();
    if (!viewport) throw new Error("缺少来源窗格");
    await spaceRow(rows, "beta").click();
    await expect(active.getByRole("region", { name: "Tab bar" })).toContainText("beta");
    await settled("Main");
    await expect(page).toHaveURL(/space=sp-beta/);
    // 来源电脑的槽常挂在后台（ADR-0028），不卸载。
    expect(
      await slot.evaluate(
        (el) => el.isConnected && el.getAttribute("data-scene-role") === "hidden",
      ),
    ).toBe(true);
    const before = await page.evaluate(() => history.length);
    await page.goBack();
    await settled("第二标签");
    expect(
      await viewport.evaluate((el) => el.isConnected && !!el.closest('[data-scene-role="active"]')),
    ).toBe(true);
    await expect
      .poll(() => page.evaluate(() => [history.length, history.state.tabId]))
      .toEqual([before, "tb-alpha-second"]);
    await page.keyboard.press("u");
    await expect
      .poll(async () => (await readProbe(join(localRoot, "scene-side.sock"))).keys)
      .toBe("75");
    expect((await readProbe(join(localRoot, "scene.sock"))).keys).toBe("");
  });

  test("终端快捷键与远端直达、跨电脑历史取消和失败重试共用窗口交接", async ({ page }) => {
    test.skip(!hc, "需要隔离 core");
    test.setTimeout(150_000);
    const { local, localRoot, remote, service } = await twoComputers(page, { probes: true });
    await coldScene(page);
    await openBrowser(page, localRoot, local.socket, service.origin);
    const title = page.getByRole("region", { name: "Tab bar" });
    const input = page.getByRole("textbox", { name: "Terminal input" }).first();
    const row = page.locator('[data-slot="inbox-row"]').filter({ hasText: "beta-agent" });
    await expect(row).toBeVisible({ timeout: 30_000 });
    const localHref = page.url();
    const initialLength = await page.evaluate(() => history.length);
    await page.getByRole("button", { name: "Filter by computer" }).click();
    await page.getByRole("menuitemradio", { name: "vps-tokyo" }).click();
    const first = page.locator('[data-slot="inbox-row"]').first();
    const href = await first.getAttribute("href");
    if (!href) throw new Error("Inbox 行没有可分享的终端地址");
    const remoteHref = new URL(href, localHref).href;
    const socket = join(
      remote.root,
      (await first.innerText()).includes("beta-side") ? "scene-side.sock" : "scene.sock",
    );
    const localSocket = join(localRoot, "scene.sock");
    const gate = await holdRemoteScreen(page);
    await input.focus();
    await page.keyboard.press(
      (await page.evaluate(() => /Mac/.test(navigator.userAgent))) ? "Meta+j" : "Control+Shift+j",
    );
    await gate.wait();
    await expect(title).toContainText("alpha");
    await expect(page.getByText("Opening…").first()).toBeVisible();
    expect(page.url()).toBe(localHref);
    await page.keyboard.press("x");
    expect((await readProbe(localSocket)).keys).toBe("");
    expect((await readProbe(socket)).keys).toBe("");
    await gate.release();
    await expect(page).toHaveURL(remoteHref);
    await expect(first).toBeFocused();
    await input.focus();
    await page.keyboard.press("r");
    await expect.poll(async () => (await readProbe(socket)).keys).toBe("72");
    const count = initialLength + 1;
    expect(await page.evaluate(() => history.length)).toBe(count);
    await page.goBack();
    await expect(title).toContainText("alpha");
    await expect(input).toBeFocused();

    // 完成这次返回，冷模式会卸下已经校尺过的原槽。前进时远端必须重新取得整屏。
    await expect(page.locator("[data-scene-handoff], [data-scene-sizing]")).toHaveCount(0);
    await expect(page.locator('[data-scene-role="target"]')).toHaveCount(0);
    const late = await holdRemoteScreen(page, new URL(remoteHref).pathname.split("/").at(-2));
    await page.goForward();
    await late.wait();
    await expect(title).toContainText("alpha");
    await page.goBack();
    await late.release();
    await expect(page).toHaveURL(localHref);
    await expect(page.getByText("Opening…")).toHaveCount(0);
    await expect(input).toBeFocused();
    await input.press("a");
    await expect.poll(async () => (await readProbe(localSocket)).keys).toBe("61");
    expect((await readProbe(socket)).keys).toBe("72");

    await companion?.stop();
    await page.goForward();
    const failure = page.getByRole("alert").filter({ hasText: "Retry" });
    await expect(failure).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(localHref);
    await expect(title).toContainText("alpha");
    await expect(input).toBeFocused();
    expect(await page.evaluate(() => history.length)).toBe(count);
    const remoteStatus = page
      .locator('[data-slot="computer-spaces"]')
      .filter({ hasText: "beta" })
      .locator('[data-slot="status-dot"]')
      .first();
    // 等账号确认此次掉线，避免把重连前的旧「在线」当成新中继会话已经建立。
    await expect(remoteStatus).toHaveAttribute("title", "Offline", { timeout: 45_000 });
    companion = runCompanion(remote.env);
    await companion.origin;
    await expect(remoteStatus).toHaveAttribute("title", "Online", { timeout: 45_000 });
    await failure.getByRole("button", { name: "Retry" }).click();
    await expect(page).toHaveURL(remoteHref, { timeout: 20_000 });
    await expect(input).toBeFocused();
    expect(await page.evaluate(() => history.length)).toBe(count);
    const direct = await page.context().newPage();
    try {
      await direct.addInitScript(pauseRemoteScreen);
      await direct.goto(remoteHref);
      await expect(direct.getByText("Opening…").first()).toBeVisible({ timeout: 20_000 });
      await expect
        .poll(() => direct.evaluate(() => typeof Reflect.get(window, "resumeTargetScreen")))
        .toBe("function");
      await expect(direct.getByRole("textbox", { name: "Terminal input" })).toHaveCount(0);
      // 模拟首次通道真实打开失败：原 Worker 超时结束后，重试要在 30 秒负缓存期内另开连接。
      await expect(direct.getByRole("alert").filter({ hasText: "Retry" })).toBeVisible({
        timeout: 18_000,
      });
      await direct.getByRole("alert").getByRole("button", { name: "Retry" }).click();
      const ready = direct.getByRole("textbox", { name: "Terminal input" });
      await expect(ready).toBeFocused({ timeout: 20_000 });
      await ready.press("d");
      await expect.poll(async () => (await readProbe(socket)).keys).toBe("7264");
      expect((await readProbe(localSocket)).keys).toBe("61");
    } finally {
      await direct.close();
    }
  });

  for (const entry of ["Inbox", "Spaces"]) {
    test(`跨电脑目标的晚到首帧不能覆盖后选的 Inbox（从 ${entry} 发起）；断线可重试，撤权撤下已发布窗格`, async ({
      page,
    }) => {
      test.skip(!hc, "需要隔离 core");
      test.setTimeout(120_000);
      const { local, localRoot, remote, service } = await twoComputers(page, { probes: true });
      await coldScene(page);
      await openBrowser(page, localRoot, local.socket, service.origin);
      const row = (title: string) =>
        page.locator('[data-slot="inbox-row"]').filter({ hasText: title });
      const breadcrumb = page
        .getByRole("region", { name: "Tab bar" })
        .locator('[data-slot="space-breadcrumb"]');
      await expect(row("beta-agent")).toBeVisible({ timeout: 30_000 });
      const input = page.getByRole("textbox", { name: "Terminal input" }).first();
      await expect(breadcrumb).toContainText("alpha");
      const spaces = page.locator('[data-slot="sidebar-spaces"]');
      await expect(row("alpha-agent")).toHaveAttribute("aria-current", "true");
      const remoteEntry = entry === "Inbox" ? row("beta-agent") : spaceRow(spaces, "beta");
      const gate = await holdRemoteScreen(page);
      await remoteEntry.click();
      await gate.wait();
      await expect(page.getByRole("status").filter({ hasText: /^Opening…$/ })).toBeVisible();
      await expect(spaceRow(spaces, "alpha")).toHaveAttribute("aria-pressed", "true");
      await expect(row("alpha-agent")).toHaveAttribute("aria-current", "true");
      await expect(row("beta-agent")).not.toHaveAttribute("aria-current");
      await row("alpha-agent").click();
      await gate.release();
      await expect(breadcrumb).toContainText("alpha");
      await expect(input).toBeFocused();
      await input.press("a");
      await expect
        .poll(async () => (await readProbe(join(localRoot, "scene.sock"))).keys)
        .toBe("61");
      expect((await readProbe(join(remote.root, "scene.sock"))).keys).toBe("");
      await companion?.stop();
      await row("beta-agent").click();
      const failure = page.getByRole("alert").filter({ hasText: "Retry" });
      await expect(failure).toBeVisible({ timeout: 20_000 });
      await expect(breadcrumb).toContainText("alpha");
      await expect(row("alpha-agent")).toHaveAttribute("aria-current", "true");
      await expect(input).toBeFocused();
      const remoteDot = page
        .locator('[data-slot="computer-spaces"]')
        .filter({ hasText: "beta" })
        .locator('[data-slot="status-dot"]')
        .first();
      await expect(remoteDot).toHaveAttribute("title", "Offline", { timeout: 45_000 });
      companion = runCompanion(remote.env);
      await companion.origin;
      await expect(remoteDot).toHaveAttribute("title", "Online", { timeout: 45_000 });
      const selectionFrames = await page.evaluateHandle(() => {
        const frames = new Set<string>();
        let frame: number;
        function sample() {
          const space = document.querySelector('[data-slot="space-row"][aria-pressed="true"]');
          const agent = document.querySelector(
            '[data-slot="inbox-row"][aria-current] [data-slot="inbox-title"]',
          );
          frames.add(`${space?.getAttribute("data-space-id")}/${agent?.textContent}`);
          frame = requestAnimationFrame(sample);
        }
        sample();
        return () => {
          cancelAnimationFrame(frame);
          return [...frames];
        };
      });
      await failure.getByRole("button", { name: "Retry" }).click();
      await expect(breadcrumb).toContainText("beta", { timeout: 20_000 });
      await expect(spaceRow(spaces, "beta")).toHaveAttribute("aria-pressed", "true");
      await expect(row("beta-agent")).toHaveAttribute("aria-current", "true");
      await expect(row("alpha-agent")).not.toHaveAttribute("aria-current");
      await page.evaluate(() => new Promise<number>(requestAnimationFrame));
      expect(await selectionFrames.evaluate((finish) => finish())).toEqual([
        "sp-alpha/alpha-agent",
        "sp-beta/beta-agent",
      ]);
      await selectionFrames.dispose();
      const id = /^\s*([0-9a-f]{12})\s/m.exec(runDevices(remote.env).output)?.[1];
      if (!id) throw new Error("隔离目标没有登记测试浏览器");
      expect(runDevices(remote.env, "revoke", id).code).toBe(0);
      await expect(page.getByRole("region", { name: "Terminal screen" })).toHaveCount(0, {
        timeout: 20_000,
      });
      await expect(page.locator("[data-scene-handoff], [data-scene-sizing]")).toHaveCount(0);
    });
  }

  test("另一个环境预热的实时窗格在撤权后释放，点击同一入口不能再发布它", async ({ page }) => {
    test.skip(!hc, "需要隔离 core");
    test.setTimeout(90_000);
    const { local, localRoot, remote, service } = await twoComputers(page, { probes: true });
    await openBrowser(page, localRoot, local.socket, service.origin);
    const target = page.locator('[data-slot="inbox-row"]').filter({ hasText: "beta-agent" });
    const source = page.locator('[data-slot="inbox-row"]').filter({ hasText: "alpha-agent" });
    const title = page
      .getByRole("region", { name: "Tab bar" })
      .locator('[data-slot="space-breadcrumb"]');
    await expect(target).toBeVisible({ timeout: 30000 });
    await expect(target).toHaveAttribute("data-unread", "true");
    // 真实打开一次来确定目标网格。后台观察始终不能改变 PTY 尺寸。
    await target.click();
    await expect(title).toContainText("beta");
    await expect(page.locator("[data-scene-handoff], [data-scene-sizing]")).toHaveCount(0);
    await source.click();
    await expect(title).toContainText("alpha");
    await expect(page.locator("[data-scene-handoff], [data-scene-sizing]")).toHaveCount(0);
    await target.hover();
    const prepared = page.locator('[data-scene-speculative] [data-scene-space="sp-beta"]');
    // 同一 Tab 另一个 Inbox 窗格也能在空闲期备好；只有所点窗格已是这份画面的焦点才算热命中。
    const preparedTarget = prepared.filter({
      has: page
        .locator('[data-slot="pane-card"][data-focused="true"]')
        .filter({ hasText: "beta-agent" }),
    });
    await expect(preparedTarget).toHaveCount(1, { timeout: 20000 });
    await expect(preparedTarget.locator("canvas").first()).toBeAttached();
    await target.click();
    await expect(title).toContainText("beta");
    await expect(page.locator("[data-scene-handoff]")).toHaveCount(0);
    await source.click();
    await expect(title).toContainText("alpha");
    await target.hover();
    await expect(preparedTarget).toHaveCount(1, { timeout: 20000 });
    const id = /^\s*([0-9a-f]{12})\s/m.exec(runDevices(remote.env).output)?.[1];
    if (!id) throw new Error("隔离目标没有登记测试浏览器");
    expect(runDevices(remote.env, "revoke", id).code).toBe(0);
    await expect(prepared).toHaveCount(0, { timeout: 20000 });
    if (await target.isVisible()) await target.click();
    await expect(page.getByRole("region", { name: "Tab bar" })).toContainText("alpha");
    await expect(page.locator("[data-scene-handoff], [data-scene-sizing]")).toHaveCount(0);
    expect((await readProbe(join(remote.root, "scene.sock"))).keys).toBe("");
  });

  test("准备中的远程终端撤权时撤回候选，迟到首帧不再发布", async ({ page }) => {
    test.skip(!hc, "需要隔离 core");
    test.setTimeout(60_000);
    const { local, localRoot, remote, service } = await twoComputers(page, { probes: true });
    await coldScene(page);
    await openBrowser(page, localRoot, local.socket, service.origin);
    const target = page.locator('[data-slot="inbox-row"]').filter({ hasText: "beta-agent" });
    await expect(target).toBeVisible({ timeout: 30_000 });
    const gate = await holdRemoteScreen(page);
    await target.click();
    await gate.wait();
    const id = /^\s*([0-9a-f]{12})\s/m.exec(runDevices(remote.env).output)?.[1];
    if (!id) throw new Error("隔离目标没有登记测试浏览器");
    expect(runDevices(remote.env, "revoke", id).code).toBe(0);
    await gate.release();
    await expect(page.getByRole("alert").filter({ hasText: "Retry" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.locator('[data-scene-role="target"]')).toHaveCount(0);
    await expect(page.locator("[data-scene-handoff], [data-scene-sizing]")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Tab bar" })).toContainText("alpha");
    await expect(page.getByRole("textbox", { name: "Terminal input" }).first()).toBeFocused();
    expect((await readProbe(join(remote.root, "scene.sock"))).keys).toBe("");
  });

  for (const cancel of [false, true]) {
    test(
      cancel
        ? "取消仍在校尺的远端候选后，来源实时窗格恢复真实输入"
        : "接管回执晚于下一次 Inbox 选择时丢弃前一终端的首键",
      async ({ page }) => {
        test.skip(!hc, "需要隔离 core");
        test.setTimeout(90_000);
        const take = await installScreenTakeGate(page);
        const { local, localRoot, remote, service } = await twoComputers(page, { probes: true });
        await coldScene(page);
        await openBrowser(page, localRoot, local.socket, service.origin);
        const row = (name: string) =>
          page.locator('[data-slot="inbox-row"]').filter({ hasText: name });
        const title = page
          .getByRole("region", { name: "Tab bar" })
          .locator('[data-slot="space-breadcrumb"]');
        await expect(row("beta-agent")).toBeVisible({ timeout: 30_000 });
        const front = page.locator('[data-scene-role="active"] .terminal-viewport canvas').first();
        const source = await front.elementHandle();
        const remoteKeys = async () => (await readProbe(join(remote.root, "scene.sock"))).keys;
        await take.hold();
        await row("beta-agent").click();
        await expect.poll(take.held).toBeGreaterThan(0);
        await expect(title).toContainText("alpha");
        expect(
          await source.evaluate((canvas) => canvas.isConnected && canvas.clientWidth > 0),
        ).toBe(true);
        await page.keyboard.press("q");
        expect(await remoteKeys()).toBe("");
        expect((await readProbe(join(localRoot, "scene.sock"))).keys).toBe("");

        await row(cancel ? "alpha-agent" : "alpha-side").click();
        await take.release();
        await expect(title).toContainText("alpha");
        await expect(page.locator("[data-scene-handoff], [data-scene-sizing]")).toHaveCount(0);
        const inputs = page.getByRole("textbox", { name: "Terminal input" });
        await expect(cancel ? inputs.first() : inputs.last()).toBeFocused();
        await page.keyboard.press("a");
        const targetProbe = join(localRoot, cancel ? "scene.sock" : "scene-side.sock");
        await expect.poll(async () => (await readProbe(targetProbe)).keys).toBe("61");
        expect(await remoteKeys()).toBe("");
      },
    );
  }

  test("跨槽目标首发后中继断线，原场景恢复焦点并丢弃目标排队的首键", async ({ page }) => {
    test.skip(!hc, "需要隔离 core");
    test.setTimeout(90_000);
    const take = await installScreenTakeGate(page);
    const { local, localRoot, remote, service } = await twoComputers(page, { probes: true });
    await coldScene(page);
    await openBrowser(page, localRoot, local.socket, service.origin);
    const target = page.locator('[data-slot="inbox-row"]').filter({ hasText: "beta-agent" });
    await expect(target).toBeVisible({ timeout: 30000 });
    const source = page.locator('[data-scene-role="active"] textarea').first();
    await source.press("s");
    const keys = async (root: string) => (await readProbe(join(root, "scene.sock"))).keys;
    await expect.poll(() => keys(localRoot)).toBe("73");
    const url = page.url();
    const length = await page.evaluate(() => history.length);
    await take.hold();
    await target.click();
    await expect.poll(take.held).toBeGreaterThan(0);
    await page.keyboard.press("q");
    expect(await keys(remote.root)).toBe("");
    await companion?.stop();
    await expect(page.getByRole("alert").filter({ hasText: "Retry" })).toBeVisible({
      timeout: 20_000,
    });
    await take.release();
    await expect(page.getByRole("region", { name: "Tab bar" })).toContainText("alpha");
    await expect(source).toBeFocused();
    await expect(page).toHaveURL(url);
    expect(await page.evaluate(() => history.length)).toBe(length);
    await page.keyboard.press("a");
    await expect.poll(() => keys(localRoot)).toBe("7361");
    expect(await keys(remote.root)).toBe("");
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Close settings" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Retry" })).toBeVisible();
    await expect(page).toHaveURL(url);
  });

  test("两台电脑挂同一账号：侧栏两组各自的 Space、分支和 Inbox，筛选只看一台，远端掉线显示离线点 @desktop", async ({
    page,
  }) => {
    test.skip(
      process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
      "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
    );
    test.setTimeout(240_000);
    const { localRoot, service, github, evidence } = await twoComputers(page);

    // 桌面未登录：只有本机一组，没有「全部电脑」筛选。
    app = await launchDesktop(localRoot, service.origin);
    const window = await app.firstWindow({ timeout: 10_000 });
    const spaces = window.locator('[data-slot="sidebar-spaces"]');
    await expect(spaceRow(spaces, "alpha")).toBeVisible({ timeout: 20_000 });
    await expect(spaces.locator('[data-slot="computer-spaces"]')).toHaveCount(1);
    await expect(window.getByRole("button", { name: "Filter by computer" })).toHaveCount(0);
    await window.screenshot({ path: join(evidence, "cross-computer-signed-out.png") });

    // 登录同一账号：侧栏两组，本机在前；远端组头是账号里的名字和在线点，Space 带分支和落后数。
    await signInDesktop(app, window, service, github);
    await expect(window.getByRole("region", { name: "Account" })).toContainText("Ada Lovelace");
    await window.goto(new URL("/", window.url()).href);
    const localPath = await localWorkbench(window);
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
      "Online",
      { timeout: 30_000 },
    );
    await expect(spaceRow(tokyo, "beta").locator('[data-slot="space-branch"]')).toHaveText("main", {
      timeout: 30_000,
    });
    await expect(spaceRow(tokyo, "alpha")).toHaveCount(0);
    // Inbox 汇总两台电脑的 agent：副标题是各自的 Space 名。
    const inbox = window.locator('[data-slot="sidebar-inbox"]');
    const agentRow = (title: string) =>
      inbox.locator('[data-slot="inbox-row"]').filter({ hasText: title });
    await expect(agentRow("alpha-agent")).toBeVisible({ timeout: 30_000 });
    await expect(agentRow("beta-agent")).toBeVisible({ timeout: 30_000 });
    await expect(agentRow("beta-agent").locator('[data-slot="inbox-space"]')).toHaveText("beta");
    await expect(agentRow("alpha-agent").locator('[data-slot="inbox-space"]')).toHaveText("alpha");
    // G7（SIGO-115）状态栏：两台电脑在线；主区本机 alpha 不在 git 仓库里，不写分支。
    const status = window.getByRole("contentinfo", { name: "Status bar" });
    await expect(status.locator('[data-slot="status-online"]')).toHaveText("2 computers online", {
      timeout: 30_000,
    });
    await expect(status.locator('[data-slot="status-branch"]')).toHaveCount(0);
    await window.screenshot({ path: join(evidence, "cross-computer-all.png") });

    // 筛到 vps-tokyo：Inbox 和 Spaces 只剩那台；⌘K 的范围标签写电脑名，只搜得到那台的 Space。
    const filter = window.getByRole("button", { name: "Filter by computer" });
    await expect(filter).toHaveText("All computers");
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
    const palette = window.getByRole("dialog", { name: "Command palette" });
    await expect(palette.locator('[data-slot="palette-scope"]')).toHaveText("vps-tokyo");
    await expect(palette.getByRole("option", { name: /beta/ }).first()).toBeVisible();
    await expect(palette.getByRole("option", { name: /alpha/ })).toHaveCount(0);
    await window.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    // 筛选按设备记住：重新载入后仍是 vps-tokyo。
    await window.reload();
    await expect(window.getByRole("button", { name: "Filter by computer" })).toHaveText(
      "vps-tokyo",
      {
        timeout: 20_000,
      },
    );
    await window.getByRole("button", { name: "Filter by computer" }).click();
    await window.getByRole("menuitemradio", { name: "All computers" }).click();
    await expect(spaces.locator('[data-slot="computer-spaces"]')).toHaveCount(2, {
      timeout: 20_000,
    });

    // SIGO-118 A2：跨电脑跳转只换主区，侧栏不重新挂载。先收起 Spaces 段，按 ⌘J 跳到另一台电脑上等你处理的终端：
    // 焦点留在侧栏那一行，Spaces 段仍收起；再收起 Inbox 段、后退回本机，Inbox 段仍收起。
    await spaces.getByRole("button", { name: /^Spaces/ }).click();
    await expect(spaces).toHaveAttribute("data-state", "closed");
    const remoteTerminal = (url: URL) =>
      /^\/computers\/[0-9a-f-]{36}\/terminals\//.test(url.pathname) &&
      !url.pathname.startsWith(`${localPath}/`);
    // ⌘J 按 Inbox 顺序走，本机的 alpha-agent 可能排在前面：最多按两次。
    for (let presses = 0; presses < 2 && !remoteTerminal(new URL(window.url())); presses += 1) {
      await nativeKey(app, "J", ["meta"]);
      await expect(window).toHaveURL(/\/terminals\//, { timeout: 20_000 });
    }
    await expect(window).toHaveURL(remoteTerminal, { timeout: 20_000 });
    await expect(window.getByRole("region", { name: "Terminal screen" })).toBeVisible({
      timeout: 30_000,
    });
    const focused = window.locator(":focus");
    await expect(focused).toHaveAttribute("data-slot", "inbox-row");
    await expect(focused).toContainText("beta-agent");
    await expect(spaces).toHaveAttribute("data-state", "closed");
    await inbox.getByRole("button", { name: /^Inbox/ }).click();
    await expect(inbox).toHaveAttribute("data-state", "closed");
    await window.goBack();
    await expect(window).toHaveURL((url) => !remoteTerminal(url), { timeout: 20_000 });
    await expect(inbox).toHaveAttribute("data-state", "closed");
    await inbox.getByRole("button", { name: /^Inbox/ }).click();
    await spaces.getByRole("button", { name: /^Spaces/ }).click();
    await expect(spaces).toHaveAttribute("data-state", "open");
    await window.goto(new URL(localPath, window.url()).href);
    await expect(spaces.locator('[data-slot="computer-spaces"]')).toHaveCount(2, {
      timeout: 30_000,
    });

    // 从 Inbox 打开远端终端，主区进入那台电脑的 beta Space，并把输入焦点交给目标窗格。
    await agentRow("beta-agent").click();
    await expect(window).toHaveURL(
      (url) => isOtherComputer(url, localPath) && url.searchParams.has("space"),
      { timeout: 20_000 },
    );
    const pane = window.locator('[data-slot="pane-card"]').first();
    await expect(pane).toContainText("beta-agent", { timeout: 30_000 });
    await expect(pane.locator(".terminal-viewport textarea")).toBeFocused();
    await expect(spaceRow(group(spaces, 1), "beta")).toHaveAttribute("aria-pressed", "true");
    await expect(agentRow("beta-agent")).toHaveAttribute("aria-current", "true");
    await expect(agentRow("alpha-agent")).not.toHaveAttribute("aria-current");
    // 状态栏的分支跟着焦点终端换到那台电脑的 beta 主工作树。
    await expect(status.locator('[data-slot="status-branch"]')).toHaveText("beta · main", {
      timeout: 30_000,
    });
    await expect(status.locator('[data-slot="status-online"]')).toHaveText("2 computers online");

    // 远端掉线：组头换成离线点，已读到的 Space 仍然列出；主区窗格保留最后一帧并显示失联条。
    await companion?.stop();
    await expect(group(spaces, 1).locator('[data-slot="status-dot"]').first()).toHaveAttribute(
      "title",
      "Offline",
      { timeout: 45_000 },
    );
    await expect(spaceRow(group(spaces, 1), "beta")).toBeVisible();
    await expect(window.locator('[data-slot="pane-lost-bar"]')).toContainText(
      /vps-tokyo (just went unreachable|unreachable for \d+ min) · this is the view from before it went offline/,
      { timeout: 45_000 },
    );
    // 主区那台电脑失联：状态栏只剩本机在线。
    await expect(status.locator('[data-slot="status-online"]')).toHaveText("1 computer online");
    await window.screenshot({ path: join(evidence, "cross-computer-offline.png") });
  });

  test("远端电脑撤销本机：组头「无法访问」；那台电脑恢复后点「重试」立刻重新接入 @desktop", async ({
    page,
  }) => {
    test.skip(
      process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
      "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
    );
    test.setTimeout(240_000);
    const { localRoot, remote, service, github, evidence } = await twoComputers(page);
    app = await launchDesktop(localRoot, service.origin);
    const window = await app.firstWindow({ timeout: 10_000 });
    const spaces = window.locator('[data-slot="sidebar-spaces"]');
    await expect(spaceRow(spaces, "alpha")).toBeVisible({ timeout: 20_000 });
    await signInDesktop(app, window, service, github);
    await window.goto(new URL("/", window.url()).href);
    const tokyo = group(spaces, 1);
    const dot = tokyo.locator('[data-slot="status-dot"]').first();
    await expect(dot).toHaveAttribute("title", "Online", { timeout: 45_000 });

    // 在线点可能先按账号列表的在线状态亮起：等桌面真正经中继接入（读到那台电脑的 Space、设备列表里有它）。
    await expect(spaceRow(tokyo, "beta")).toBeVisible({ timeout: 45_000 });
    const listedDevice = () => /^\s+([0-9a-f]{12})\s/m.exec(runDevices(remote.env).output)?.[1];
    await expect.poll(listedDevice, { timeout: 30_000 }).toBeDefined();
    // 那台电脑撤销本机：下一次读目录被拒，组头写「无法访问」并给「重试」。
    const desktopDevice = listedDevice();
    expect(desktopDevice).toBeDefined();
    expect(runDevices(remote.env, "revoke", desktopDevice!).code).toBe(0);
    await expect(dot).toHaveAttribute("title", "Unable to access", { timeout: 45_000 });
    const refused = tokyo.locator('[data-slot="computer-refused"]');
    await expect(refused).toContainText("This computer refused access");
    await window.screenshot({ path: join(evidence, "remote-refused.png") });

    // 那台电脑解除撤销：被拒后组头不再自己轮询，仍是「无法访问」（不随 10 秒一次的轮询自己恢复）……
    expect(runDevices(remote.env, "restore", desktopDevice!).code).toBe(0);
    await window.waitForTimeout(12_000);
    await expect(dot).toHaveAttribute("title", "Unable to access");
    // ……点「重试」重新读目录、重新接入，回到在线。
    await refused.getByRole("button", { name: "Retry" }).click();
    await expect(dot).toHaveAttribute("title", "Online", { timeout: 30_000 });
    await expect(refused).toHaveCount(0);
    await expect(spaceRow(tokyo, "beta")).toBeVisible({ timeout: 30_000 });
    await window.screenshot({ path: join(evidence, "remote-retried.png") });
  });

  test("升级：主进程存的旧设备钥文件被清掉，桌面渲染进程按新设备经 grant 接入，那台电脑提示「新设备已连接」 @desktop", async ({
    page,
  }) => {
    test.skip(
      process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
      "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
    );
    test.setTimeout(240_000);
    const { localRoot, remote, service, github, evidence } = await twoComputers(page);
    // 升级前的桌面在 userData 里留着 safeStorage 加密的各电脑设备钥（SIGO-112 起的 `remote-devices.bin`）。
    const legacy = join(localRoot, "desktop", "remote-devices.bin");
    mkdirSync(dirname(legacy), { recursive: true });
    writeFileSync(legacy, "legacy device keys");
    app = await launchDesktop(localRoot, service.origin);
    const window = await app.firstWindow({ timeout: 10_000 });
    const spaces = window.locator('[data-slot="sidebar-spaces"]');
    await expect(spaceRow(spaces, "alpha")).toBeVisible({ timeout: 20_000 });
    expect(existsSync(legacy)).toBe(false);
    // 那台电脑上还没有任何设备。
    expect(runDevices(remote.env).output).toContain("No devices can access this computer yet");

    // 登录后侧栏经渲染进程的中继客户端接入那台电脑：中继 WebSocket 从工作台页面直接发出。
    const sockets: string[] = [];
    window.on("websocket", (socket) => sockets.push(socket.url()));
    await signInDesktop(app, window, service, github);
    await window.goto(new URL("/", window.url()).href);
    const tokyo = group(spaces, 1);
    await expect(tokyo.locator('[data-slot="status-dot"]').first()).toHaveAttribute(
      "title",
      "Online",
      { timeout: 45_000 },
    );
    await expect(spaceRow(tokyo, "beta")).toBeVisible({ timeout: 30_000 });
    const remoteId = sockets
      .map((url) => /\/v1\/environments\/([0-9a-f-]{36})\/browser$/.exec(url)?.[1])
      .find(Boolean);
    expect(remoteId, sockets.join("\n")).toBeDefined();
    // 那台电脑把桌面当作经账号新接入的设备：自报类型是「电脑」（不是按 User-Agent 猜的浏览器），待确认。
    const notice =
      /New device connected: (.+) \(computer\) just connected to this computer through your account\./.exec(
        companion?.output() ?? "",
      );
    expect(notice, companion?.output()).not.toBeNull();
    expect(notice?.[1]).not.toMatch(/Chrome|Electron|browser/i);
    expect(runDevices(remote.env).output).toMatch(
      /computer {2}Account sign-in.*New device, unconfirmed/,
    );
    // 设备钥在渲染进程的 IndexedDB 里（不可导出），主进程没有再写回旧文件。
    expect(existsSync(legacy)).toBe(false);

    // 查看与接管：打开那台电脑上的探针终端，只看时探针没收到字节，首次输入即接管，字节落在那台电脑的 PTY。
    const probeSocket = join(remote.root, "probe.sock");
    const probeAddress = remote.core.run(
      "remote-probe",
      remote.root,
      "python3",
      "-u",
      probeScript,
      probeSocket,
    );
    // 那台 core 的 id 从 Inbox 里 beta-agent 的链接读（`/computers/<id>/terminals/<core>/<地址>`）。
    const betaRow = window
      .locator('[data-slot="inbox-row"]')
      .filter({ hasText: "beta-agent" })
      .first();
    await expect(betaRow).toHaveAttribute("href", /\/terminals\//, { timeout: 30_000 });
    const betaHref = await betaRow.getAttribute("href");
    const coreId = /\/terminals\/([^/]+)\//.exec(betaHref ?? "")?.[1];
    expect(coreId, betaHref ?? "").toBeDefined();
    await window.goto(
      new URL(`/computers/${remoteId}/terminals/${coreId}/${probeAddress}`, window.url()).href,
    );
    const output = window.getByRole("region", { name: "Terminal screen" });
    await expect(output).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(async () => (await readProbe(probeSocket)).keys, { timeout: 20_000 })
      .toBe("");
    await output.press("Enter");
    await window.keyboard.type("B");
    await expect
      .poll(async () => (await readProbe(probeSocket)).keys, { timeout: 20_000 })
      .toBe("42");
    await window.screenshot({ path: join(evidence, "cross-computer-upgrade.png") });
  });

  test("对远端电脑新建 Space 和终端：等那台电脑批准前没有 `+`，批准后组头 `+` 和新建终端都落在那台 core 上 @desktop", async ({
    page,
  }) => {
    test.skip(
      process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
      "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
    );
    test.setTimeout(240_000);
    const { localRoot, local, remote, service, github, evidence } = await twoComputers(page, {
      approval: true,
    });
    app = await launchDesktop(localRoot, service.origin);
    const window = await app.firstWindow({ timeout: 10_000 });
    const spaces = window.locator('[data-slot="sidebar-spaces"]');
    await expect(spaceRow(spaces, "alpha")).toBeVisible({ timeout: 20_000 });
    await signInDesktop(app, window, service, github);
    await window.goto(new URL("/", window.url()).href);
    const localPath = await localWorkbench(window);
    await expect(spaces.locator('[data-slot="computer-spaces"]')).toHaveCount(2, {
      timeout: 30_000,
    });
    const home = group(spaces, 0);
    const tokyo = group(spaces, 1);
    const create = (computer: Locator) =>
      computer.getByRole("button", { name: "New Space on this computer" });

    // 那台电脑开着「新设备需批准」：组头是等批准的琥珀点和核对码，没有 `+`；新建终端的落点里也没有它。
    await expect(tokyo.locator('[data-slot="status-dot"]').first()).toHaveAttribute(
      "title",
      "Waiting for approval on this computer",
      { timeout: 30_000 },
    );
    const approval = tokyo.locator('[data-slot="computer-approval"]');
    await expect(approval).toContainText(/Verification code [0-9A-Z]{4}-[0-9A-Z]{4}/);
    const code = /Verification code ([0-9A-Z]{4}-[0-9A-Z]{4})/.exec(
      (await approval.textContent()) ?? "",
    )?.[1];
    await expect(create(home)).toBeVisible();
    await expect(create(tokyo)).toHaveCount(0);
    await window.screenshot({ path: join(evidence, "remote-create-approval.png") });
    await nativeKey(app, "T", ["meta"]);
    const dialog = window.getByRole("dialog", { name: "New terminal" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Where" }).click();
    await expect(
      window.getByRole("menuitemradio", { name: /alpha|Home directory/ }).first(),
    ).toBeVisible();
    await expect(window.getByRole("group", { name: "vps-tokyo" })).toHaveCount(0);
    await window.keyboard.press("Escape");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);

    // 在那台电脑上按核对码批准：组头转为在线，出现 `+`。
    const listed = runDevices(remote.env).output;
    const pending = new RegExp(`^\\s*([0-9a-f]{12})\\s.*Verification code ${code}`, "m").exec(
      listed,
    )?.[1];
    expect(pending, listed).toBeDefined();
    const approved = runDevices(remote.env, "approve", pending!);
    expect(approved.code, approved.output).toBe(0);
    await expect(tokyo.locator('[data-slot="status-dot"]').first()).toHaveAttribute(
      "title",
      "Online",
      { timeout: 45_000 },
    );
    await expect(create(tokyo)).toBeVisible({ timeout: 30_000 });

    // 组头 `+`（SIGO-197 一步新建）：在那台电脑的 core 上直接建 Space、首个标签和 shell，主区换到它；
    // 名称按那台电脑上的主目录自动生成，随后双击面包屑改名为 gamma。
    const previous = new Set(
      (await readCoreLayout(remote.core.socket)).value.spaces.map(({ id }) => id),
    );
    await create(tokyo).click();
    await expect
      .poll(async () => (await readCoreLayout(remote.core.socket)).value.spaces.length)
      .toBe(previous.size + 1);
    const created = (await readCoreLayout(remote.core.socket)).value.spaces.find(
      ({ id }) => !previous.has(id),
    )!;
    await expect(window).toHaveURL(
      (url) => isOtherComputer(url, localPath) && url.searchParams.get("space") === created.id,
      { timeout: 20_000 },
    );
    await expect(tokyo.locator(`[data-space-id="${created.id}"]`)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(
      window.locator(
        `.window-scene-slot[data-scene-role="active"] .workspace-tree[data-scene-space="${created.id}"]:not([hidden])`,
      ),
    ).toBeVisible();
    await window.locator('[data-slot="space-breadcrumb"]').dblclick();
    await window.getByLabel("Space name").fill("gamma");
    await window.getByLabel("Space name").press("Enter");
    await expect(spaceRow(group(spaces, 1), "gamma")).toHaveAttribute("aria-pressed", "true", {
      timeout: 30_000,
    });
    const remoteLayout = await readCoreLayout(remote.core.socket);
    const gamma = remoteLayout.value.spaces.find(({ name }) => name === "gamma");
    const gammaTerminal = gamma?.tabs[0]?.root.children[0]?.content?.terminal;
    expect(gamma?.id).toBe(created.id);
    expect(gammaTerminal).toMatch(/^t\d+$/);
    expect(remote.core.terminals()).toContain(gammaTerminal);
    // 本机 core 没有 gamma。
    expect((await readCoreLayout(local.socket)).value.spaces.map(({ name }) => name)).toEqual([
      "alpha",
    ]);
    await window.screenshot({ path: join(evidence, "remote-create-space.png") });

    // 回到本机的 alpha，⌘T 新建终端，落点选 vps-tokyo / beta / beta-feat：终端开在那台 core 的工作树里，主区跟过去。
    await spaceRow(group(spaces, 0), "alpha").click();
    await expect(window).toHaveURL((url) => url.pathname === localPath, { timeout: 20_000 });
    await expect(window.locator('[data-slot="pane-card"]').first()).toContainText("alpha-agent", {
      timeout: 30_000,
    });
    const localTerminals = local.terminals();
    await nativeKey(app, "T", ["meta"]);
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Where" }).click();
    const remoteTargets = window.getByRole("group", { name: "vps-tokyo" });
    await expect(remoteTargets).toBeVisible({ timeout: 20_000 });
    await remoteTargets.getByRole("menuitemradio", { name: /beta-feat/ }).click();
    const where = dialog.getByRole("button", { name: "Where" });
    await expect(where).toContainText("vps-tokyo");
    await expect(where).toContainText("feat/x");
    // 落点不在主区的 Space：只能开新标签。
    await expect(dialog.getByRole("radio", { name: "Split right" })).toBeDisabled();
    await dialog.getByRole("radio", { name: /shell/ }).click();
    await dialog.getByLabel("Task name").fill("remote-task");
    await window.screenshot({ path: join(evidence, "remote-new-terminal-dialog.png") });
    await dialog.getByRole("button", { name: /Create/ }).click();
    await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    await expect(window).toHaveURL((url) => isOtherComputer(url, localPath), { timeout: 20_000 });
    const task = (await readCoreLayout(remote.core.socket)).value.spaces
      .find(({ id }) => id === "sp-beta")
      ?.tabs.find(({ name }) => name === "remote-task")?.root.children[0]?.content?.terminal;
    expect(task).toMatch(/^t\d+$/);
    expect(remote.core.get(task!).cwd).toBe(join(remote.root, "core", "beta-feat"));
    expect(local.terminals()).toEqual(localTerminals);
    await expect(spaceRow(group(spaces, 1), "beta")).toHaveAttribute("aria-pressed", "true", {
      timeout: 30_000,
    });
    await window.screenshot({ path: join(evidence, "remote-new-terminal.png") });
  });
});
