import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { pageAccessSession } from "./api-probe.ts";
import { createDevice, environmentRequest, proveDevice } from "./environment-client.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

// 设备接入：账号所有者的浏览器经中继打开电脑，代签 grant 只用一次就成为受信设备，之后凭设备钥读取隔离 core 的目录。
// Companion 不再提供本机页面和配对入口；拿到别人的 AccessSession 也不能代替设备钥。

test("账号设备经代签 grant 接入一次，之后凭设备钥读取隔离 core 的目录", async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/hb-pair-");
  const socketPath = join(root, "core.sock");
  const terminal = {
    address: "t1",
    name: "sigo-directory-probe",
    title: "",
    state: "live",
    // 带前台进程的终端进 Inbox 降级列表：侧栏是打开终端的入口。
    foreground: { cwd: "/" },
  };
  // CI 在 Unix socket 边界复现 hc 的线协议。本地可切换到真实隔离 core。
  const hc = process.env.SIGO_TEST_HC;
  const fixture = createServer((socket) => {
    let pending = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      pending += chunk;
      for (let newline = pending.indexOf("\n"); newline >= 0; newline = pending.indexOf("\n")) {
        const { id, method } = JSON.parse(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
        const result =
          method === "hello"
            ? { core: { id: "fixture-core" }, generation: 1 }
            : method === "events.subscribe"
              ? // Inbox 投影的订阅：给快照后保持连接，不再发事件。
                { channel: null, seq: 0, terminals: [terminal] }
              : { terminals: [terminal] };
        socket.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
      }
    });
  });
  const coreEnv: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: root,
    HC_SESSION: "sigo-test",
    HC_SOCKET: socketPath,
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
  };
  delete coreEnv.HC_TERMINAL_ID;
  const runCore = (...args: string[]) =>
    execFileSync(hc ?? "hc", args, { env: coreEnv, cwd: root, encoding: "utf8", timeout: 10_000 });
  const other = await browser.newContext();
  let linked: LinkedEnvironment | undefined;
  let coreStarted = false;
  try {
    if (hc) {
      runCore("server", "start");
      coreStarted = true;
      const { address } = JSON.parse(
        runCore(
          "run",
          "--bg",
          "--no-parent",
          "--no-notify",
          "--name",
          terminal.name,
          "/bin/sleep",
          "60",
        ),
      );
      terminal.address = address;
    } else {
      fixture.listen(socketPath);
      await once(fixture, "listening");
    }

    linked = await startLinkedEnvironment({ browser, root, coreSocket: socketPath });
    const { target } = linked;

    // Companion 的本机监听（ADR-0014）：页面是本机工作台，本机直连的 API 只认本机主人 cookie，
    // 没有 cookie 的请求（包括设备接入端点）一律 403；受信设备只经中继隧道进来。没有本机配对入口。
    const local = await linked.companion.origin;
    expect((await fetch(local)).status).toBe(200);
    for (const path of ["/api/terminals", "/api/connect", "/api/challenge"]) {
      const unauthenticated = await fetch(`${local}${path}`, {
        method: "POST",
        headers: { Origin: local, "Content-Type": "application/json" },
        body: "{}",
      });
      expect(unauthenticated.status, path).toBe(403);
    }
    expect(
      (
        await fetch(`${local}/api/pair`, {
          method: "POST",
          headers: { Origin: local, "Content-Type": "application/json" },
          body: "{}",
        })
      ).status,
    ).toBe(403);

    // 未受信的设备凭密钥连接被拒，不能跳过 grant。
    const stranger = await createDevice();
    expect(
      (
        await environmentRequest(
          target,
          "/api/connect",
          await proveDevice(target, stranger, "connect"),
        )
      ).status,
    ).toBe(401);

    let grants = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/grant"))
        grants++;
    });
    await linked.signIn(page);
    await page.goto(linked.remoteHref);
    // 侧栏列出这台电脑的终端，链接指向它的地址。
    await expect(page.getByRole("link", { name: terminal.name, exact: true })).toHaveAttribute(
      "href",
      new RegExp(`/terminals/[^/]+/${terminal.address}\\?`),
    );
    expect(grants).toBe(1);
    await page.reload();
    await expect(page.getByRole("link", { name: terminal.name, exact: true })).toBeVisible();
    expect(grants).toBe(1);

    // 拿到这个浏览器的 AccessSession 也不够：会话用途的请求还要设备钥签名。
    const session = (await pageAccessSession(page)) ?? null;
    expect(session).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const forged = await environmentRequest(
      target,
      "/api/terminals",
      await proveDevice(target, stranger, "directory", session),
      session,
    );
    expect(forged.status).toBe(403);

    // 另一个没登录账号的浏览器打开同一地址看不到终端：环境工作台是受保护路由，先去登录页。
    const anonymous = await other.newPage();
    await anonymous.goto(linked.remoteHref);
    await expect(anonymous.getByRole("heading", { name: "Sign in to Sigo" })).toBeVisible();
    // 登录页带着原地址（path 加 search），登录后回到这台电脑的工作台。
    const login = new URL(anonymous.url());
    expect(login.pathname).toBe("/login");
    const back = new URL(login.searchParams.get("redirect") ?? "", login.origin);
    const opened = new URL(linked.remoteHref);
    expect({ pathname: back.pathname, search: Object.fromEntries(back.searchParams) }).toEqual({
      pathname: opened.pathname,
      search: Object.fromEntries(opened.searchParams),
    });
    await expect(anonymous.getByRole("link", { name: terminal.name, exact: true })).toHaveCount(0);

    // 退出后会话失效；重新连接凭设备钥直接接入，不再申请 grant。
    await page.getByRole("link", { name: /Account and devices/ }).click();
    await page.getByRole("button", { name: "Sign out of this computer" }).click();
    await expect(page.getByRole("heading", { name: "Signed out of this computer" })).toBeVisible();
    const challenge = await environmentRequest(
      target,
      "/api/challenge",
      { purpose: "directory" },
      session,
    );
    expect(challenge.status).toBe(401);
    // 退出后设置弹窗关掉，工作台自己给「重新连接」；连上后侧栏直接列出终端。
    await page.getByRole("button", { name: "Reconnect" }).click();
    await expect(page.getByRole("link", { name: terminal.name, exact: true })).toBeVisible();
    expect(grants).toBe(1);
  } finally {
    await other.close();
    await linked?.dispose();
    if (fixture.listening) {
      fixture.close();
      await once(fixture, "close");
    }
    if (coreStarted) runCore("server", "stop");
    rmSync(root, { recursive: true, force: true });
  }
});
