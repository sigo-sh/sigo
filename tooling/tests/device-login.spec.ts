import { mkdtempSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { createTestAccount } from "../../apps/relay/test/accounts.ts";
import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { routeGitHub, signInAs, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { runLogin } from "./companion-fixture.ts";

// `sigo login`：真实 Companion CLI 申请设备码，用户在 Web 确认页批准，环境挂到账号后出现在「我的电脑」。
// 服务是本地 Worker（Miniflare + 已提交迁移），GitHub 由替身扮演。CLI 按服务给的 5 秒间隔轮询。

let site: AccountSite | undefined;
let root: string | undefined;
let login: ReturnType<typeof runLogin> | undefined;

test.afterEach(async () => {
  login?.stop();
  await site?.dispose();
  if (root) rmSync(root, { recursive: true, force: true });
  site = undefined;
  root = undefined;
  login = undefined;
});

function startLogin(service: URL) {
  root = mkdtempSync("/tmp/hb-login-");
  login = runLogin({
    ...process.env,
    HOME: root,
    SIGO_STATE_DIR: join(root, "state"),
    SIGO_SERVICE_ORIGIN: service.origin,
  });
  return login;
}

async function openConfirmation(page: Page, cli: ReturnType<typeof runLogin>) {
  const url = await cli.verification;
  // 服务签出的确认地址是 Web 的 `/device?service=…&user_code=…`。
  expect(url.pathname).toBe("/device");
  expect(url.searchParams.get("service")).toBe(site?.service.origin.origin);
  const code = url.searchParams.get("user_code") ?? "";
  expect(code).toMatch(/^[A-Z2-9]{8}$/);
  // 终端里显示的短码与确认页上的一致（XXXX-XXXX）。
  const shown = `${code.slice(0, 4)}-${code.slice(4)}`;
  expect(cli.output()).toContain(shown);
  await page.goto(url.href);
  return shown;
}

test.setTimeout(60_000);

test("未登录时先用 GitHub 登录，确认短码后 CLI 把这台电脑挂到账号，「我的电脑」显示离线", async ({
  page,
}) => {
  const github = fakeGitHub();
  site = await startAccountSite({ github });
  await routeGitHub(page, github);
  const cli = startLogin(site.service.origin);
  const code = await openConfirmation(page, cli);

  await expect(page.getByRole("heading", { name: "登录 Sigo" })).toBeVisible();
  await page.getByRole("button", { name: "使用 GitHub 继续" }).click();

  await expect(page.getByRole("heading", { name: "确认登录这台电脑" })).toBeVisible();
  // 登录完成后回到确认页原地址，短码仍在地址里。
  expect(new URL(page.url()).pathname).toBe("/device");
  await expect(page.getByLabel("短码")).toHaveText(code);
  await expect(page.getByRole("main")).toContainText("Ada Lovelace");
  await page.getByRole("button", { name: "确认登录" }).click();
  await expect(page.getByRole("heading", { name: "已确认" })).toBeVisible();

  const result = await cli.exit;
  expect(result.code, result.output).toBe(0);
  expect(result.output).toContain("这台电脑已挂到账号 Ada Lovelace");

  await page.getByRole("link", { name: "查看我的电脑" }).click();
  await expect(page.getByRole("heading", { name: "我的电脑" })).toBeVisible();
  const list = page.getByRole("list", { name: "电脑列表" });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list.getByRole("listitem")).toContainText(hostname());
  await expect(list.getByRole("listitem")).toContainText("离线");
  await expect(page.getByText("电脑 1 / 3 台")).toBeVisible();
  // 「查看我的电脑」回到 `/`，地址里不再带短码，刷新不会再回到确认页。
  expect(new URL(page.url()).pathname).toBe("/");
  expect(new URL(page.url()).searchParams.has("user_code")).toBe(false);
});

test("电脑配额已满时确认页提前提示，确认后 CLI 明确说明没有挂上", async ({ page }) => {
  site = await startAccountSite({ bindings: { SIGO_ENVIRONMENT_QUOTA: "1" } });
  const d1 = await site.service.d1();
  const account = await createTestAccount(d1, { name: "grace" });
  await d1
    .prepare(
      "INSERT INTO environment_links (environment_id, account_id, public_key, name, linked_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(crypto.randomUUID(), account.accountId, "k".repeat(87), "home-mini", Date.now())
    .run();
  await signInAs(page, site.service, account.sessionToken);
  const cli = startLogin(site.service.origin);
  await openConfirmation(page, cli);

  await expect(page.getByRole("alert")).toContainText("电脑已达上限（1 / 1 台）");
  await page.getByRole("button", { name: "确认登录" }).click();
  const result = await cli.exit;
  expect(result.code, result.output).toBe(1);
  expect(result.output).toContain("账号 grace 的电脑已达上限（1 / 1 台），这台电脑没有挂上");

  await page.getByRole("link", { name: "查看我的电脑" }).click();
  await expect(page.getByRole("list", { name: "电脑列表" }).getByRole("listitem")).toHaveText(
    /home-mini/,
  );
  await expect(page.getByRole("alert")).toContainText("电脑已达上限（1 / 1 台）");
});

test("在确认页拒绝后 CLI 提示已拒绝并退出", async ({ page }) => {
  site = await startAccountSite();
  const account = await createTestAccount(await site.service.d1());
  await signInAs(page, site.service, account.sessionToken);
  const cli = startLogin(site.service.origin);
  await openConfirmation(page, cli);

  await page.getByRole("button", { name: "不是我，拒绝" }).click();
  await expect(page.getByRole("heading", { name: "已拒绝" })).toBeVisible();
  const result = await cli.exit;
  expect(result.code, result.output).toBe(1);
  expect(result.output).toContain("登录已被拒绝");
});
