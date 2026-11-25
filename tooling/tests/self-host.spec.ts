import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import type { TestService } from "../../apps/relay/test/service.ts";
import {
  routeGitHub,
  startAccountSite,
  startLocalService,
  type AccountSite,
} from "./account-fixture.ts";
import { runCompanion, runLogin } from "./companion-fixture.ts";
import { captureScreen, startCore } from "./core-fixture.ts";

// 登录页「官方 / 自定义服务」切换：本地 Worker 扮演自建服务，GitHub 由替身扮演，不走真实 OAuth。

const cleanups: (() => unknown)[] = [];
test.afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

async function site(options: Parameters<typeof startAccountSite>[0] = {}) {
  const started: AccountSite = await startAccountSite(options);
  cleanups.push(() => started.dispose());
  return started;
}

async function selfHosted(options: Parameters<typeof startLocalService>[0]) {
  const started = await startLocalService(options);
  cleanups.push(() => started.service.dispose());
  return started;
}

async function tryService(page: Page, address: string) {
  await page.getByLabel("服务地址").fill(address);
  await page.getByRole("button", { name: "连接" }).click();
}

test("填错服务地址时说明原因，仍停在当前服务的登录页", async ({ page }) => {
  const current = await site();
  const otherWeb = await selfHosted({ webOrigin: "https://workbench.example.com" });
  const misdeclared = await selfHosted({
    webOrigin: current.webOrigin,
    declaredOrigin: "https://relay.example.com",
  });
  // 起一台再关掉，得到一个确定连不上的地址。
  const closed = await startLocalService({ webOrigin: current.webOrigin });
  const closedAddress = closed.address.origin;
  await closed.service.dispose();

  await page.goto(current.entry);
  await expect(page.getByRole("contentinfo")).toContainText(
    `服务器 · ${current.service.origin.host}`,
  );
  // 测试构建没有注入官方服务，当前服务按自定义显示。
  await page.getByRole("button", { name: "更换服务器" }).click();
  const problem = page.getByRole("alert");

  await tryService(page, "http://relay.example.com");
  await expect(problem).toHaveText("服务地址要用 https:// 开头，不带路径。");
  await tryService(page, "https://relay.example.com/sigo");
  await expect(problem).toHaveText("服务地址要用 https:// 开头，不带路径。");

  await tryService(page, closedAddress);
  await expect(problem).toHaveText("连不上这个地址，请检查地址和网络。");

  // 静态网页不是 Sigo 服务（/.well-known/sigo 404）。
  await tryService(page, current.webOrigin);
  await expect(problem).toHaveText("这个地址不是 Sigo 服务。");

  await tryService(page, misdeclared.address.origin);
  await expect(problem).toHaveText(
    "这台服务器声明的地址是 relay.example.com，与填写的不一致。请检查它的 SIGO_SERVICE_ORIGIN。",
  );

  await tryService(page, otherWeb.address.origin);
  await expect(problem).toContainText("这台服务器只允许从 workbench.example.com 登录。");
  const elsewhere = new URL(
    (await problem
      .getByRole("link", { name: "去 workbench.example.com 登录" })
      .getAttribute("href")) ?? "",
  );
  expect(elsewhere.origin).toBe("https://workbench.example.com");
  expect(elsewhere.searchParams.get("service")).toBe(otherWeb.address.origin);

  // 一直没离开当前服务。
  expect(new URL(page.url()).searchParams.get("service")).toBe(current.service.origin.origin);
  await page.getByRole("button", { name: "取消" }).click();
  await expect(page.getByLabel("服务地址")).toHaveCount(0);
});

test("直接打开配错的服务时登录页说明原因，并能换一台服务器", async ({ page }) => {
  const current = await site();
  const empty = await selfHosted({
    webOrigin: current.webOrigin,
    bindings: {
      GITHUB_CLIENT_ID: "",
      GITHUB_CLIENT_SECRET: "",
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "",
    },
  });
  const entry = new URL(current.entry);
  entry.searchParams.set("service", empty.address.origin);
  await page.goto(entry.href);
  await expect(page.getByRole("alert")).toHaveText("这台服务器还没有配置登录方式。");
  await expect(page.getByRole("button", { name: "使用 GitHub 继续" })).toHaveCount(0);
  await page.getByRole("button", { name: "更换服务器" }).click();
  await tryService(page, current.service.origin.origin);
  await expect(page.getByRole("button", { name: "使用 GitHub 继续" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("service")).toBe(current.service.origin.origin);
});

test("切到自建服务后登录、看到电脑并打开终端", async ({ page }) => {
  test.setTimeout(90_000);
  // 真实 core 的 socket 路径受 104 字节限制，macOS 的 TMPDIR 太长，用 /tmp。
  const root = mkdtempSync("/tmp/sigo-sh-");
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const official = await site();
  const github = fakeGitHub();
  const own: { service: TestService; address: URL } = await selfHosted({
    webOrigin: official.webOrigin,
    github,
    persistRoot: join(root, "service"),
  });
  // core 放在隔离 HOME 的 XDG 运行目录里，`sigo start` 不设 HC_SOCKET，靠本机扫描找到它。
  const runtime = join(root, "run");
  mkdirSync(join(runtime, "herdr-core"), { recursive: true, mode: 0o700 });
  const core = await startCore(
    join(root, "core"),
    "self-host-probe",
    join(runtime, "herdr-core", "c.sock"),
  );
  cleanups.push(() => core.stop());
  const screen = await captureScreen(page);
  await routeGitHub(page, github);

  await page.goto(official.entry);
  await page.getByRole("button", { name: "更换服务器" }).click();
  // 用户常省略 https://；本机开发服务带 http:// 才能连。
  await tryService(page, own.address.origin + "/");
  await expect(page.getByRole("heading", { name: "登录 Sigo" })).toBeVisible();
  await expect(page.getByRole("contentinfo")).toContainText(`服务器 · ${own.address.host}`);
  expect(new URL(page.url()).searchParams.get("service")).toBe(own.address.origin);

  await page.getByRole("button", { name: "使用 GitHub 继续" }).click();
  await expect(page.getByRole("heading", { name: "我的电脑" })).toBeVisible();

  // 电脑经 `sigo login` 挂到自建服务上的同一账号。
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: root,
    XDG_RUNTIME_DIR: runtime,
    SIGO_STATE_DIR: join(root, "companion"),
    SIGO_SERVICE_ORIGIN: own.address.origin,
  };
  const login = runLogin(env);
  cleanups.push(() => login.stop());
  await page.goto((await login.verification).href);
  await page.getByRole("button", { name: "确认登录" }).click();
  const linked = await login.exit;
  expect(linked.code, linked.output).toBe(0);
  const companion = runCompanion(env);
  cleanups.push(() => companion.stop());
  await companion.origin;
  await expect.poll(companion.output).toContain("已连上 core（本机扫描）。");

  const home = new URL(official.entry);
  home.searchParams.set("service", own.address.origin);
  // 「我的电脑」定时刷新，电脑接入中继后自动变成可打开。
  await page.goto(home.href);
  const computer = page.getByRole("listitem", { name: hostname() }).getByRole("link");
  await expect(computer).toBeVisible({ timeout: 20_000 });
  await computer.click();
  await page.getByRole("link", { name: "self-host-probe" }).click();
  await expect.poll(screen).toContain("KEYS[]");
});
