import { mkdtempSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { expect, test, type ElectronApplication } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { routeGitHub, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { runLogin } from "./companion-fixture.ts";
import { launchDesktop, signInDesktop } from "./desktop-fixture.ts";

// SIGO-66：先用 `sigo login` 把这台电脑挂到账号，再打开桌面。桌面没有账号会话，「账号与设备」页显示
// 「已挂到账号，桌面未登录」并给出登录入口；托管的 Companion 照常按账号链接接入中继。之后在桌面登录同一账号，
// 沿用已有的 EnvironmentLink：服务端仍只有一条链接，配额计数不变。

let site: AccountSite | undefined;
let root: string | undefined;
let app: ElectronApplication | undefined;
let login: ReturnType<typeof runLogin> | undefined;

test.afterEach(async () => {
  login?.stop();
  await app?.close();
  await site?.dispose();
  if (root) rmSync(root, { recursive: true, force: true });
  login = undefined;
  app = undefined;
  site = undefined;
  root = undefined;
});

async function environmentLinks(site: AccountSite) {
  const { results } = await (
    await site.service.d1()
  )
    .prepare("SELECT environment_id, account_id FROM environment_links")
    .all<{ environment_id: string; account_id: string }>();
  return results;
}

test("sigo login 挂好的电脑在桌面显示「已挂到账号，桌面未登录」，桌面登录同一账号后仍只有一条链接 @desktop", async ({
  page,
}) => {
  test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.setTimeout(120_000);
  root = mkdtempSync("/tmp/hbdl-");
  const github = fakeGitHub();
  site = await startAccountSite({ github });
  const { service } = site;

  // 命令行挂到账号：设备码在 Web 确认页用同一 GitHub 账号批准。
  await routeGitHub(page, github);
  login = runLogin({
    ...process.env,
    HOME: root,
    SIGO_STATE_DIR: join(root, "state"),
    SIGO_SERVICE_ORIGIN: service.origin.origin,
  });
  await page.goto((await login.verification).href);
  await page.getByRole("button", { name: "使用 GitHub 继续" }).click();
  await page.getByRole("button", { name: "确认登录" }).click();
  const result = await login.exit;
  expect(result.code, result.output).toBe(0);
  const linked = await environmentLinks(site);
  expect(linked).toHaveLength(1);

  // 起桌面（同一个状态目录），进入「账号与设备」。
  app = await launchDesktop(root, service.origin);
  const window = await app.firstWindow({ timeout: 10_000 });
  await window.goto(new URL("/?settings=account", window.url()).href);
  const account = window.getByRole("region", { name: "账号" });
  await expect(account).toContainText("已挂到账号，桌面未登录");
  await expect(account).toContainText(service.origin.host);
  await expect(account.getByRole("button", { name: "使用 GitHub 继续" })).toBeVisible();

  // 桌面没登录，托管的 Companion 仍按账号链接接入中继：Web「我的电脑」里这台电脑在线。
  await page.getByRole("link", { name: "查看我的电脑" }).click();
  const computers = page.getByRole("list", { name: "电脑列表" });
  await expect(computers.getByRole("listitem")).toHaveCount(1);
  await expect(computers.getByRole("listitem")).toContainText(hostname());
  await expect(computers.getByRole("listitem")).toContainText(/在线 · \d+ ms/, { timeout: 20_000 });
  await expect(page.getByText("电脑 1 / 3 台")).toBeVisible();

  // 桌面登录同一账号：变为已登录，沿用原链接，没有第二条，配额计数不变。
  await signInDesktop(app, window, service, github);
  await expect(account).toContainText("Ada Lovelace");
  await expect(account).not.toContainText("已挂到账号，桌面未登录");
  await expect(account.getByRole("alert")).toHaveCount(0);
  const mine = window.getByRole("list").filter({ hasText: "这台电脑" });
  await expect(mine.getByRole("listitem")).toHaveCount(1);
  await expect(window.getByText("1 / 3 台")).toBeVisible();
  expect(await environmentLinks(site)).toEqual(linked);
  await page.reload();
  await expect(computers.getByRole("listitem")).toHaveCount(1);
  await expect(page.getByText("电脑 1 / 3 台")).toBeVisible();
});
