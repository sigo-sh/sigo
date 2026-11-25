import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { _electron, expect, test } from "@playwright/test";

const desktop = fileURLToPath(new URL("../../apps/desktop/", import.meta.url));
const probe = fileURLToPath(new URL("../../docs/prototypes/dual-viewer/probe.py", import.meta.url));
const directViewer = fileURLToPath(new URL("./direct-viewer.py", import.meta.url));
const hc = process.env.SIGO_TEST_HC;

test("桌面离线发现 core，操作布局和终端，关窗后找回同一程序", async () => {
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
  let app: Awaited<ReturnType<typeof _electron.launch>> | undefined;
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
    run(
      "run",
      "--bg",
      "--no-parent",
      "--no-notify",
      "--name",
      "other-terminal",
      "/bin/sleep",
      "120",
    );
    const launch = () =>
      _electron.launch({
        executablePath: execFileSync(process.execPath, ["-p", 'require("electron")'], {
          cwd: desktop,
          encoding: "utf8",
        }).trim(),
        args: [desktop, `--user-data-dir=${join(root, "desktop")}`],
        env,
        timeout: 10_000,
      });
    app = await launch();
    let page = await app.firstWindow({ timeout: 10_000 });
    const terminal = () => page.getByRole("link", { name: "desktop-probe", exact: true });
    await expect(terminal()).toBeVisible();
    expect(
      await page.evaluate(() => ({
        require: typeof Reflect.get(window, "require"),
        bridge: Object.keys(Reflect.get(window, "desktopWorkbench")),
      })),
    ).toEqual({
      require: "undefined",
      bridge: [
        "discover",
        "account",
        "signIn",
        "cancelSignIn",
        "signOut",
        "environments",
        "devices",
        "companion",
        "onCompanionChange",
        "core",
        "addPhone",
        "loginItem",
        "onLoginItemChange",
        "onDevicesChange",
        "onAccountChange",
      ],
    });
    // 没有配置账号服务：只在本机使用，不显示登录入口。
    await expect(page.getByRole("region", { name: "账号" })).toHaveCount(0);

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

    const layout = page.getByRole("region", { name: "Workspace" });
    await layout.getByLabel("Layout name").fill("Engineering");
    const newSpace = layout.getByRole("button", { name: "New space" });
    await expect(newSpace).toBeEnabled();
    await newSpace.press("Enter");
    await expect(layout.getByRole("region", { name: "Terminal output" })).toHaveCount(1);
    await layout.getByLabel("Layout name").fill("Second tab");
    await layout.getByRole("button", { name: "New tab" }).press("Enter");
    const secondTab = layout
      .getByRole("navigation", { name: "Tabs" })
      .getByRole("button", { name: "Second tab" });
    await expect(secondTab).toHaveAttribute("aria-pressed", "true");
    await layout.getByLabel("Terminal for new panes").selectOption({
      label: "other-terminal (t2)",
    });
    const split = layout.getByRole("button", { name: "Split right" });
    await expect(split).toBeEnabled();
    await split.press("Enter");
    await expect(layout.getByRole("region", { name: "Terminal output" })).toHaveCount(2);
    await layout
      .getByRole("navigation", { name: "Tabs" })
      .getByRole("button")
      .first()
      .press("Enter");
    await expect(layout.getByRole("region", { name: "Terminal output" })).toHaveCount(1);

    await page
      .getByRole("region", { name: "Terminals", exact: true })
      .getByRole("link", { name: "desktop-probe" })
      .press("Enter");
    await expect(
      page.getByText(
        /Other direct clients and Companion connections can still send input and resize/,
      ),
    ).toBeVisible();
    const before = await readProbe();
    await page.getByRole("button", { name: "Take control" }).press("Enter");
    await expect(page.getByText("You have control")).toBeVisible();
    const draft = page.getByLabel("Reply draft");
    await draft.focus();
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
    await expect(draft).toHaveValue("你好");
    expect((await readProbe()).keys).toBe("");
    await draft.press("Enter");
    await expect.poll(async () => (await readProbe()).keys).toBe("e4bda0e5a5bd0d");
    const output = page.getByRole("region", { name: "Terminal output" });
    await output.press("Enter");
    await page.keyboard.press("Control+c");
    await expect.poll(async () => (await readProbe()).keys).toBe("e4bda0e5a5bd0d03");
    await page.keyboard.press("Shift+Escape");
    await expect(output).toBeFocused();
    const active = await readProbe();
    expect(active.grid).not.toEqual(before.grid);
    expect(active.pid).toBe(before.pid);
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
      await expect(page.getByText("You have control")).toBeVisible();
      console.log("桌面真实终端探针", { before, active, direct });
    } finally {
      cli.stdin.end();
      expect((await cliClosed)[0]).toBe(0);
    }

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
    await expect(page.getByRole("button", { name: "Second tab" })).toBeVisible();
    await page
      .getByRole("region", { name: "Terminals", exact: true })
      .getByRole("link", { name: "desktop-probe" })
      .click();
    await expect(page.getByText("Read only", { exact: true })).toBeVisible();
    await expect.poll(readProbe).toEqual({ ...before, keys: keysWithCli });
  } finally {
    try {
      await app?.close();
    } finally {
      if (started) run("server", "stop");
      rmSync(root, { recursive: true, force: true });
    }
  }
});
