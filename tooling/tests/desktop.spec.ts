import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

import { installApiProbe } from "./api-probe.ts";
import { layoutRpc } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey } from "./desktop-keyboard.ts";

const probe = fileURLToPath(new URL("../../docs/prototypes/dual-viewer/probe.py", import.meta.url));
const directViewer = fileURLToPath(new URL("./direct-viewer.py", import.meta.url));
const hc = process.env.SIGO_TEST_HC;

// 桌面的终端画面来自终端 Host 的差分帧，按键、粘贴、尺寸经端口直达 Host（SIGO-179、SIGO-180；SIGO-183 起是
// 唯一路径）。探针的 keys、grid、pid 断言与改造前相同。
// 标题写成字面量：设计稿 manifest 的用例登记（design:check）按标题原文查找。
test("桌面离线发现 core，操作布局和终端，关窗后找回同一程序 @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(50_000);
  const root = mkdtempSync("/tmp/hbd-");
  const coreSocket = join(root, "herdr-core", "default.sock");
  const monitor = join(root, "probe.sock");
  const env = {
    HOME: root,
    PATH: process.env.PATH ?? "",
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
    SIGO_RELAY_ORIGIN: "https://127.0.0.1:1",
    NODE_USE_ENV_PROXY: "1",
    HTTP_PROXY: "http://127.0.0.1:1",
  };
  const run = (...args: string[]) =>
    execFileSync(hc!, args, {
      env: { ...env, HC_SOCKET: coreSocket },
      cwd: root,
      encoding: "utf8",
      timeout: 10_000,
    });
  async function readProbe() {
    const socket = createConnection(monitor).setEncoding("utf8");
    let body = "";
    for await (const chunk of socket) body += chunk;
    return JSON.parse(body) as { pid: number; keys: string; grid: number[] };
  }
  let started = false;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
    run("server", "start");
    started = true;
    const { address } = JSON.parse(
      run(
        "run",
        "--bg",
        "--no-parent",
        "--no-notify",
        "--name",
        "desktop-probe",
        "python3",
        probe,
        monitor,
      ),
    ) as { address: string };
    const launch = () => launchDesktop(root);
    app = await launch();
    let page = await app.firstWindow({ timeout: 10_000 });
    const terminal = () => page.getByRole("link", { name: "desktop-probe", exact: true });
    await expect(terminal()).toBeVisible();
    expect(
      await page.evaluate(() => ({
        require: typeof Reflect.get(window, "require"),
        bridge: Object.keys(Reflect.get(window, "desktopWorkbench")).sort(),
        local: document.querySelector<HTMLMetaElement>('meta[name="sigo-local-environment"]')
          ?.content,
      })),
    ).toEqual({
      require: "undefined",
      local: expect.stringMatching(/^[0-9a-f-]{36}$/),
      // Host 接口只含原生壳能力与桌面账号会话（ADR-0014）；本机环境 id 来自页面上的本机环境标记。
      bridge: [
        // 账号服务与本机名（SIGO-167）：渲染进程经 Web 的中继客户端打开账号下其他电脑。
        "service",
        "deviceName",
        "titleBar",
        "shortcuts",
        // 终端 Host 端口交接（ADR-0017，SIGO-178）：只要一条 MessagePort，数据不经主进程。
        "terminalHost",
        "clipboard",
        "account",
        "signIn",
        "cancelSignIn",
        "signOut",
        "environments",
        // 经中继打开其他电脑的账号材料：只有中继 JWT 与代签 grant，没有 Bearer（SIGO-167）。
        "relay",
        "addDeviceLogin",
        "onCompanionChange",
        "loginItem",
        "onLoginItemChange",
        "onAccountChange",
      ].sort(),
    });
    // MainCards 画板四块：侧栏全高 ｜ 标签栏 44px / 窗格区 / 状态栏 28px。
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    const box = async (locator: ReturnType<typeof page.locator>) => {
      const found = await locator.boundingBox();
      if (!found) throw new Error("区域不可见。");
      return found;
    };
    const sidebarBox = await box(page.getByRole("complementary", { name: "侧栏" }));
    const tabsBox = await box(page.getByRole("region", { name: "标签栏" }));
    const statusBox = await box(page.getByRole("contentinfo", { name: "状态栏" }));
    expect(sidebarBox).toMatchObject({ x: 0, y: 0, width: 264, height: viewport.height });
    expect(tabsBox).toMatchObject({ x: 264, y: 0, height: 44, width: viewport.width - 264 });
    expect(statusBox).toMatchObject({ x: 264, height: 28, y: viewport.height - 28 });
    if (process.platform === "darwin") {
      // hiddenInset：侧栏顶行和标签栏空白处是窗口拖动区，标签栏里的控件不是。
      expect(await page.evaluate(() => document.documentElement.dataset.titlebar)).toBe("inset");
      const region = (selector: string) =>
        page
          .locator(selector)
          .first()
          .evaluate((element) => getComputedStyle(element).getPropertyValue("-webkit-app-region"));
      expect(await region(".workbench-titlebar")).toBe("drag");
      expect(await region(".workbench-tabs")).toBe("drag");
      expect(await region(".workbench-titlebar button")).toBe("no-drag");
      expect(
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0]?.getWindowButtonPosition(),
        ),
      ).toEqual({ x: 16, y: 16 });

      // 应用菜单展示当前组合，由页面决定是否消费按键。
      await expect
        .poll(() =>
          app!.evaluate(({ Menu }) =>
            ["command-palette", "toggle-sidebar"].map((id) => {
              const item = Menu.getApplicationMenu()?.getMenuItemById(id);
              return [item?.label, item?.accelerator ?? null];
            }),
          ),
        )
        .toEqual([
          ["命令面板  ⇧⌘P", null],
          ["收起侧栏  ⌘B", null],
        ]);
    }

    // 没有配置账号服务：只在本机使用，不显示登录入口。
    await expect(page.getByRole("region", { name: "账号" })).toHaveCount(0);

    // 旧的「Sigo / Local core / 头像」顶栏已删：侧栏收在底栏，入口只有三个。
    await expect(page.getByText("Local core")).toHaveCount(0);
    const footer = page.getByLabel("底栏");
    await expect(footer.getByRole("button", { name: "添加手机" })).toBeVisible();
    await expect(footer.getByRole("link", { name: /账号与设备/ })).toBeVisible();
    await expect(footer.getByRole("link", { name: "设置" })).toBeVisible();

    // 「添加手机」未登录也能打开，只提示先去登录。
    await footer.getByRole("button", { name: "添加手机" }).click();
    const addPhone = page.getByRole("dialog", { name: "添加手机" });
    await expect(addPhone).toContainText("先登录账号");
    await addPhone.getByRole("button", { name: "关闭" }).click();
    await expect(addPhone).toHaveCount(0);

    // 头像进「账号与设备」，齿轮进设置。
    await footer.getByRole("link", { name: /账号与设备/ }).click();
    await expect(page.getByRole("navigation", { name: "设置" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "设置" })).toContainText("没有配置账号服务");
    await page.getByRole("button", { name: "关闭设置" }).click();
    await expect(terminal()).toBeVisible();
    await page.getByLabel("底栏").getByRole("link", { name: "设置" }).click();
    await expect(page.getByRole("region", { name: "本机 core" })).toContainText(
      "已连上本机 herdr-core",
    );
    await page.getByRole("button", { name: "关闭设置" }).click();
    await expect(terminal()).toBeVisible();

    // 收起后标签栏左侧出现展开按钮，刷新（重启后）保持。
    const sidebar = page.getByRole("complementary", { name: "侧栏" });
    await sidebar.getByRole("button", { name: "收起侧栏" }).click();
    await expect(sidebar).toBeHidden();
    const expand = page.getByRole("button", { name: "展开侧栏" });
    await expect(expand).toBeVisible();
    // 收起后网格列宽在下一帧布局后才生效（基线上同样偶发量到 264px），按框位置轮询。
    await expect
      .poll(() => box(page.getByRole("region", { name: "标签栏" })))
      .toMatchObject({ x: 0, width: viewport.width });
    expect(
      await expand.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const tabs = element.closest(".workbench-tabs")?.getBoundingClientRect();
        return !!tabs && box.left - tabs.left >= 72;
      }),
    ).toBe(true);
    const layoutProbe = await installApiProbe(page);
    await page.reload();
    await expect(page.getByRole("button", { name: "展开侧栏" })).toBeVisible();
    await expect(sidebar).toBeHidden();
    await page.getByRole("button", { name: "展开侧栏" }).click();
    await expect(sidebar).toBeVisible();
    // 终端有焦点时 ⌘B 也生效。
    await page.getByRole("link", { name: "desktop-probe", exact: true }).click();
    await page.getByRole("region", { name: "终端画面" }).first().focus();
    await nativeKey(app, "B", ["meta"]);
    await expect(sidebar).toBeHidden();
    await nativeKey(app, "B", ["meta"]);
    await expect(sidebar).toBeVisible();
    // ⌘, 在终端有焦点时也打开设置。
    await page.getByRole("region", { name: "终端画面" }).first().focus();
    await nativeKey(app, ",", ["meta"]);
    await expect(page.getByRole("region", { name: "本机 core" })).toContainText(
      "已连上本机 herdr-core",
    );
    // 设置叠在终端页上，关掉仍在这个终端页（SIGO-125）；再经「全部终端」回到工作台。
    await page.getByRole("button", { name: "关闭设置" }).click();
    await expect(
      page.locator(".terminal-view").getByRole("heading", { name: "desktop-probe" }),
    ).toBeVisible();
    expect(new URL(page.url()).pathname).toMatch(/\/terminals\/[^/]+\/[^/]+$/);
    await page.getByRole("link", { name: "全部终端" }).click();
    await expect(terminal()).toBeVisible();
    await expect(page.locator(".terminal-view")).toHaveCount(0);

    expect(
      await page.evaluate(async () => {
        const reply = await fetch("/api/layout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ coreId: "x".repeat(4096) }),
        });
        return reply.status;
      }),
    ).toBe(413);

    // 新建 Space 的入口归侧栏 `+`（SIGO-101）：先把两个标签写进 core 的布局。
    const tabOf = (id: string, name: string) => ({
      id,
      name,
      root: {
        type: "row",
        id,
        children: [{ id: `p-${id}`, type: "block", content: { terminal: address } }],
      },
    });
    const seeded = await layoutRpc(coreSocket, "doc.set", {
      version: 0,
      value: {
        spaces: [
          {
            id: "sp-eng",
            name: "Engineering",
            folder: "",
            tabs: [tabOf("tb-main", "Main"), tabOf("tb-second", "Second tab")],
          },
        ],
      },
    });
    expect(seeded.result).toEqual({ version: 1 });

    // 主区清场：没有调试式控件、终端表格和回复框，窗格区铺满。
    for (const gone of ["Layout name", "Terminal for new panes", "Reply draft", "Font size"])
      await expect(page.getByLabel(gone)).toHaveCount(0);
    for (const gone of ["New space", "New tab", "Refresh terminals", "Split right", "Close pane"])
      await expect(page.getByRole("button", { name: gone })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Terminals", exact: true })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "本机 core" })).toHaveCount(0);
    await expect(page.getByText(/Closing this window|Control applies/)).toHaveCount(0);
    const outputs = page.getByRole("region", { name: "终端画面" });
    await expect(outputs).toHaveCount(1, { timeout: 10_000 });
    const panesBox = await box(page.locator(".workbench-panes"));
    const paneFrames = page.locator('[data-slot="pane-card"]:visible');
    // 单窗格也是卡片（决策 0022，SIGO-155）：四周各留 6px 底色。
    const GROUND = 6;
    expect(await box(paneFrames.first())).toEqual({
      x: panesBox.x + GROUND,
      y: panesBox.y + GROUND,
      width: panesBox.width - 2 * GROUND,
      height: panesBox.height - 2 * GROUND,
    });

    const tabs = page.getByRole("tablist", { name: "标签" });
    await tabs.getByRole("tab", { name: "Second tab" }).press("Enter");
    await expect(tabs.getByRole("tab", { name: "Second tab" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    // ⌘D 拆分焦点窗格（主进程截获）：打开新建终端弹窗并预选「右侧拆分」，⌘↵ 创建；
    // 新窗格放 core 新开的终端（ADR-0008），并取得焦点。
    await nativeKey(app, "D", ["meta"]);
    const creating = page.getByRole("dialog", { name: "新建终端" });
    await expect(creating).toBeVisible();
    await expect(creating.getByRole("radio", { name: "右侧拆分" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    // 这个 Space 的终端不在 git 仓库里：落点是主目录。
    await expect(creating.getByRole("button", { name: "在哪里" })).toContainText("Engineering");
    await expect(creating.getByRole("button", { name: "在哪里" })).toContainText("主目录");
    await creating.getByRole("radio", { name: /shell/ }).click();
    await creating.getByLabel("任务名").fill("右侧 shell");
    await page.screenshot({
      path: join(process.env.SIGO_EVIDENCE_DIR ?? root, "desktop-new-terminal.png"),
    });
    await nativeKey(app, "Enter", ["meta"]);
    await expect(creating).toHaveCount(0);
    await expect(outputs).toHaveCount(2);
    await expect(paneFrames.last()).toContainText("右侧 shell");
    await expect(paneFrames.last()).toHaveAttribute("data-focused", "true");
    // 在 core 里核对：窗格放的是新开的终端（不是已有的），它的 cwd 是主目录、有进程、labels 带 Space 和任务名。
    const secondTab = (await layoutRpc(coreSocket, "doc.get")).result.value.spaces[0].tabs[1];
    expect(secondTab.root.children[0]).toMatchObject({
      type: "row",
      children: [{ id: "p-tb-second" }, { type: "block", title: "右侧 shell" }],
    });
    const created = {
      address: secondTab.root.children[0].children[1].content.terminal as string,
    };
    expect(created.address).not.toBe(address);
    const facts = JSON.parse(run("get", created.address, "--json"));
    expect(facts).toMatchObject({
      state: "live",
      cwd: root,
      labels: {
        "herdr.space": "sp-eng",
        "herdr.tab": secondTab.id,
        "sigo.name": "右侧 shell",
      },
    });
    expect(facts.argv.slice(1)).toEqual(["-l"]);
    expect(facts.pid).toBeGreaterThan(0);
    await expect(paneFrames.first()).toHaveAttribute("data-focused", "false");
    // 两张卡片放在 ground 上，外圈和中间各隔 6px（决策 0022）；焦点卡片表面更亮（surface-card），
    // 非焦点用 surface-card-dim，内容都不降不透明度（决策 0023）。
    const [left, right] = [await box(paneFrames.first()), await box(paneFrames.last())];
    // 窗格区高宽可能带小数，按设备像素取整后差不到 1px。
    expect(Math.abs(left.height - (panesBox.height - 12))).toBeLessThan(1);
    expect(Math.abs(left.width + right.width - (panesBox.width - 18))).toBeLessThan(1);
    const look = (pane: ReturnType<typeof page.locator>) =>
      pane.evaluate((element) => ({
        surface: getComputedStyle(element).backgroundColor,
        content: getComputedStyle(element.querySelector('[data-slot="pane-card-content"]')!)
          .opacity,
      }));
    const resolve = (token: string) =>
      page.evaluate((name) => {
        const probe = document.createElement("span");
        probe.style.backgroundColor = `var(--${name})`;
        document.body.append(probe);
        const color = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return color;
      }, token);
    const [card, cardDim] = [await resolve("surface-card"), await resolve("surface-card-dim")];
    expect(card).not.toBe(cardDim);
    await expect.poll(() => look(paneFrames.first())).toEqual({ surface: cardDim, content: "1" });
    await expect.poll(() => look(paneFrames.last())).toEqual({ surface: card, content: "1" });

    // 窗格菜单：展开 / 还原、字号、关闭。
    const menu = async (pane: ReturnType<typeof page.locator>, item: string) => {
      await pane.getByRole("button", { name: "窗格菜单" }).click();
      await page.getByRole("menuitem", { name: item }).click();
    };
    await menu(paneFrames.first(), "展开窗格");
    await expect(outputs).toHaveCount(1);
    await menu(paneFrames.first(), "还原窗格");
    await expect(outputs).toHaveCount(2);
    // 字号看字格宽度（画布宽 ÷ core 的列数）：这一格打开时已按获得注意接管（ADR-0016），换字号后行列按视口
    // 重算，画布宽度始终贴着视口，只比画布宽会量不出字号变化。
    const canvas = paneFrames.first().locator("canvas");
    const cellWidth = async () => {
      const grid = await paneFrames.first().locator('[data-slot="pane-grid"]').textContent();
      const cols = Number(grid?.split("×")[0]);
      const width = await canvas.evaluate((element) => element.getBoundingClientRect().width);
      return cols ? width / cols : 0;
    };
    const before18 = await cellWidth();
    expect(before18).toBeGreaterThan(0);
    await paneFrames.first().getByRole("button", { name: "窗格菜单" }).click();
    await page.getByRole("menuitem", { name: "字号" }).click();
    await page.getByRole("menuitemradio", { name: "18 px" }).click();
    await expect.poll(cellWidth).toBeGreaterThan(before18 * 1.2);
    // 菜单收起、焦点还给第一格的菜单按钮之后，再点最后一格：否则还焦点落在点击之后，焦点窗格被拉回第一格，
    // ⌘W 会关错窗格。
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(paneFrames.first().getByRole("button", { name: "窗格菜单" })).toBeFocused();
    // ⌘W 关闭焦点窗格（新建的那格）；终端仍在 core 里运行。
    await paneFrames.last().click();
    await expect(paneFrames.last()).toHaveAttribute("data-focused", "true");
    await expect(paneFrames.first()).toHaveAttribute("data-focused", "false");
    await nativeKey(app, "W", ["meta"]);
    await expect(outputs).toHaveCount(1);
    await expect(paneFrames.first()).not.toContainText("右侧 shell");
    expect(
      JSON.parse(run("ls", "--json")).terminals.map(({ address }: { address: string }) => address),
    ).toContain(created.address);
    await tabs.getByRole("tab", { name: "Main" }).press("Enter");
    await expect(outputs).toHaveCount(1);

    // G2 标签栏：面包屑是 Space 首字母方块和名字，标签带状态点（探针终端没有 agent 上报，为空闲）。
    const tabBar = page.getByRole("region", { name: "标签栏" });
    await expect(tabBar.locator('[data-slot="space-breadcrumb"]')).toHaveText("EEngineering/");
    await expect(tabs.getByRole("tab", { name: "Main" })).toHaveAttribute("data-status", "idle");
    await expect(
      tabs.getByRole("tab", { name: "Main" }).locator('[data-slot="status-dot"]'),
    ).toHaveAttribute("data-tone", "idle");
    // 标签栏 `+` 打开新建终端弹窗，默认放新标签；取消后什么也不建。
    await tabBar.getByRole("button", { name: "新建终端" }).click();
    await expect(creating.getByRole("radio", { name: "新标签" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await creating.getByRole("button", { name: "取消" }).click();
    await expect(creating).toHaveCount(0);
    // ⌘⇧D 向下拆分焦点窗格（主进程截获）：弹窗预选「下方拆分」，新窗格在下方；⌘W 再关掉它。
    await nativeKey(app, "D", ["meta", "shift"]);
    await expect(creating.getByRole("radio", { name: "下方拆分" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await creating.getByRole("button", { name: /创建/ }).click();
    await expect(outputs).toHaveCount(2);
    const [upper, lower] = [await box(paneFrames.first()), await box(paneFrames.last())];
    expect(lower.y).toBeGreaterThan(upper.y);
    // 上下两张卡片：左右各留一圈 6px 卡片间距（决策 0022）。
    expect(Math.abs(upper.width - (panesBox.width - 12))).toBeLessThan(1);
    await expect(paneFrames.last()).toHaveAttribute("data-focused", "true");
    await nativeKey(app, "W", ["meta"]);
    await expect(outputs).toHaveCount(1);
    // 双击重命名、拖动排序、中键关闭，逐个写回 core 的布局。
    const tabNames = async () =>
      (await layoutRpc(coreSocket, "doc.get")).result.value.spaces[0].tabs.map(
        ({ name }: { name: string }) => name,
      );
    const editPath = "/api/layout/edit";
    const beforeEdit = (await layoutProbe.requests(editPath)).length;
    await layoutProbe.holdReply(editPath, '"rename"');
    await tabs.getByRole("tab", { name: "Main" }).dblclick();
    await tabBar.getByLabel("标签名称").fill("主线");
    await tabBar.getByLabel("标签名称").press("Enter");
    await expect.poll(layoutProbe.held).toBe(1);
    const tabControl = tabs.getByRole("tab", { selected: true });
    await tabControl.focus();
    await expect
      .poll(() =>
        app!.evaluate(
          ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("close-pane")?.enabled,
        ),
      )
      .toBe(false);
    await tabControl.evaluate((element) => {
      element.addEventListener("keydown", (event: Event) => {
        if (event instanceof KeyboardEvent && event.key.toLowerCase() === "w")
          element.dataset.forwarded = "true";
      });
    });
    await nativeKey(app, "W", ["meta"]);
    await expect(tabControl).toHaveAttribute("data-forwarded", "true");
    expect(await layoutProbe.requests(editPath)).toHaveLength(beforeEdit + 1);
    await layoutProbe.release();
    await expect
      .poll(() =>
        app!.evaluate(
          ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("close-pane")?.enabled,
        ),
      )
      .toBe(true);
    await expect(tabs.getByRole("tab", { name: "主线" })).toHaveAttribute("aria-selected", "true");
    await expect.poll(tabNames).toEqual(["主线", "Second tab"]);
    await tabs
      .getByRole("tab", { name: "Second tab" })
      .dragTo(tabs.getByRole("tab", { name: "主线" }));
    await expect.poll(tabNames).toEqual(["Second tab", "主线"]);
    await expect(tabs.getByRole("tab")).toHaveText(["Second tab", "主线"]);
    await tabs.getByRole("tab", { name: "主线" }).click({ button: "middle" });
    await expect.poll(tabNames).toEqual(["Second tab"]);
    // 关掉的是选中的标签：改选它旁边的标签。
    await expect(tabs.getByRole("tab", { name: "Second tab" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(outputs).toHaveCount(1);

    // 直接在窗格的终端里输入，探针核对到达程序的字节；第一次输入即隐式接管。
    const before = await readProbe();
    const output = outputs.first();
    await output.press("Enter");
    await expect(output).not.toBeFocused();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", {
      text: "你好",
      selectionStart: 2,
      selectionEnd: 2,
    });
    const candidate = {
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 229,
    };
    await cdp.send("Input.dispatchKeyEvent", {
      ...candidate,
      type: "rawKeyDown",
    });
    await cdp.send("Input.insertText", { text: "你好" });
    await cdp.send("Input.dispatchKeyEvent", { ...candidate, type: "keyUp" });
    // 选字的回车不进终端。
    await expect.poll(async () => (await readProbe()).keys).toBe("e4bda0e5a5bd");
    await nativeKey(app, "Enter");
    await expect.poll(async () => (await readProbe()).keys).toBe("e4bda0e5a5bd0d");
    await page.keyboard.press("Control+c");
    await expect.poll(async () => (await readProbe()).keys).toBe("e4bda0e5a5bd0d03");
    // 方向键：探针没开应用光标模式，发 CSI A（Host 路径上由 Host 按终端模式编码，SIGO-186）。
    await page.keyboard.press("ArrowUp");
    await expect.poll(async () => (await readProbe()).keys).toBe("e4bda0e5a5bd0d031b5b41");
    // 没登记的按键原样进终端（esc、ctrl 组合）；登记过的 ⇧⌘P 被应用消费，不进终端。
    for (const [key, modifiers] of [
      ["Escape", []],
      ["D", ["control"]],
      // ⇧⌘P 放最后：面板打开后会接走焦点，之后的按键不再进终端。
      ["J", ["control"]],
      ["P", ["meta", "shift"]],
    ] as const)
      await nativeKey(app, key, [...modifiers]);
    // 登记的 ⇧⌘P 打开命令面板，探针不收到该按键。
    const paletteDialog = page.getByRole("dialog", { name: "命令面板" });
    await expect(paletteDialog).toBeVisible();
    await expect(page.getByRole("option", { name: /新建终端/ })).toContainText("⌘T");
    await nativeKey(app, "Escape");
    await expect(paletteDialog).toHaveCount(0);
    await expect.poll(async () => (await readProbe()).keys).toBe("e4bda0e5a5bd0d031b5b411b040a");
    await page.keyboard.press("Shift+Escape");
    await expect(output).toBeFocused();
    const active = await readProbe();
    expect(active.grid).not.toEqual(before.grid);
    expect(active.pid).toBe(before.pid);
    // 输入经端口直达 Host（不再每键一个 HTTP 请求），终端输出也不经主进程（开发埋点的页内计数）。
    const traffic = await page.evaluate(() => {
      const host: unknown = Reflect.get(window, "sigoTerminalHost");
      if (typeof host !== "object" || !host || !("traffic" in host)) return undefined;
      const read = host.traffic;
      return typeof read === "function" ? (read() as Record<string, number>) : undefined;
    });
    expect(traffic?.portInputs).toBeGreaterThan(0);
    expect(traffic?.frames).toBeGreaterThan(0);
    expect(traffic?.mainOutputBytes).toBe(0);
    const cli = spawn("python3", [directViewer, hc!, address, "57", "19"], {
      env: { ...env, HC_SOCKET: coreSocket },
      cwd: root,
      stdio: ["pipe", "pipe", "inherit"],
    });
    const cliClosed = once(cli, "exit");
    const keysWithCli = active.keys + "43";
    try {
      const [message] = await Promise.race([
        once(cli.stdout, "data"),
        cliClosed.then(() => {
          throw new Error("直连 CLI 提前关闭。");
        }),
      ]);
      expect(message.toString().trim()).toBe("ready");
      const direct = await readProbe();
      expect(direct).toEqual({ ...active, grid: [57, 19], keys: keysWithCli });
      console.log("桌面真实终端探针", { before, active, direct });
    } finally {
      cli.stdin.end();
      expect((await cliClosed)[0]).toBe(0);
    }

    // ⌘T 打开新建终端弹窗（主进程截获），⌘↵ 在新标签里开命令；新标签被选中，命令在登录 shell 里跑。
    await nativeKey(app, "T", ["meta"]);
    await expect(creating).toBeVisible();
    await creating
      .getByRole("textbox", { name: "命令" })
      // 输出自成一行：新标签获得注意即按窗格尺寸接管（ADR-0016），shell 收到 SIGWINCH 会清掉并重画提示符
      // 所在的那一行，和提示符同一行的输出会被一起抹掉。
      .fill("printf 'NEW-TAB-%s\\n' \"$HOME\"; exec sh");
    await creating.getByLabel("任务名").fill("新标签任务");
    await nativeKey(app, "Enter", ["meta"]);
    await expect(tabs.getByRole("tab", { name: "新标签任务" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(paneFrames.first()).toContainText("新标签任务");
    const newTab = (await layoutRpc(coreSocket, "doc.get")).result.value.spaces[0].tabs.find(
      ({ name }: { name: string }) => name === "新标签任务",
    );
    const tabTerminal = newTab?.root.children[0].content.terminal as string | undefined;
    if (!tabTerminal) throw new Error("布局里没有新标签。");
    expect(JSON.parse(run("get", tabTerminal, "--json")).labels).toEqual({
      "herdr.space": "sp-eng",
      "herdr.tab": newTab.id,
      "sigo.name": "新标签任务",
    });
    await expect.poll(() => run("read", tabTerminal)).toContain(`NEW-TAB-${root}`);
    await tabs.getByRole("tab", { name: "Second tab" }).click();

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
    await expect.poll(() => app?.windows().length ?? 0).toBe(0);
    await expect.poll(readProbe).toEqual({ ...before, keys: keysWithCli });
    if (process.platform === "darwin") {
      await app.evaluate(({ app }) => {
        app.emit("activate", {}, false);
      });
    } else {
      await app.close();
      app = await launch();
    }
    page = await app.firstWindow({ timeout: 10_000 });
    await expect(page.getByRole("tab", { name: "Second tab" })).toBeVisible();
    // 设置页「通用」里能改本机 core（工作台不再放 core 卡片）。
    await page.goto(new URL("/?settings=general", page.url()).href);
    await expect(page.getByRole("region", { name: "本机 core" })).toContainText(
      "已连上本机 herdr-core",
    );
    await page.getByRole("button", { name: "关闭设置" }).click();
    await page
      .getByRole("complementary", { name: "侧栏" })
      .getByRole("link", { name: "desktop-probe", exact: true })
      .click();
    await expect(page.locator('[data-slot="pane-grid"]')).toBeVisible();
    // 找回的是同一个程序、没有多出输入。窗口有焦点时打开即按本窗格尺寸接管（ADR-0016），PTY 尺寸与窗格
    // 显示的 core 行列一致；窗口没焦点时不接管，仍是关窗前的尺寸——两种都对，只比对 core 与窗格一致。
    await expect.poll(readProbe).toMatchObject({ pid: before.pid, keys: keysWithCli });
    await expect
      .poll(async () => {
        const [cols, rows] = (await readProbe()).grid;
        return page
          .locator('[data-slot="pane-grid"]')
          .getAttribute("aria-label")
          .then((label) => label === `${cols} 列 ${rows} 行`);
      })
      .toBe(true);
  } finally {
    try {
      await app?.close();
    } finally {
      if (started) run("server", "stop");
      rmSync(root, { recursive: true, force: true });
    }
  }
});
