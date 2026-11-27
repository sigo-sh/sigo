import { expect, test } from "@playwright/test";

import { createTestAccount } from "../../apps/relay/test/accounts.ts";
import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { routeGitHub, signInAs, startAccountSite, type AccountSite } from "./account-fixture.ts";

// 账号路径的 path 路由（ADR-0011）：认证守卫带去登录再回原地址、`service` 在应用内链接上保留、非法 `service` 不白屏。
// 测试构建没有注入官方服务，本地 Worker 就是「自建服务」。

let site: AccountSite | undefined;

test.afterEach(async () => {
  await site?.dispose();
  site = undefined;
});

/** 确认页地址：服务签出的形状（`/device?service=…&user_code=…`）。短码不存在，确认页会说明它已失效。 */
function deviceUrl(started: AccountSite, userCode: string) {
  const url = new URL("/device", started.webOrigin);
  url.searchParams.set("service", started.service.origin.origin);
  url.searchParams.set("user_code", userCode);
  return url;
}

test("未登录直接打开受保护地址，先去登录，登录后回到原地址", async ({ page }) => {
  const github = fakeGitHub();
  site = await startAccountSite({ github });
  await routeGitHub(page, github);
  const target = deviceUrl(site, "ABCD2345");

  await page.goto(target.href);
  await expect(page.getByRole("heading", { name: "登录 Sigo" })).toBeVisible();
  const login = new URL(page.url());
  expect(login.pathname).toBe("/login");
  expect(login.searchParams.get("service")).toBe(site.service.origin.origin);
  expect(login.searchParams.get("redirect")).toBe(target.pathname + target.search);

  await page.getByRole("button", { name: "使用 GitHub 继续" }).click();
  await expect(page.getByRole("heading", { name: "短码已失效" })).toBeVisible();
  const back = new URL(page.url());
  expect(back.pathname + back.search).toBe(target.pathname + target.search);
  expect(back.hash).toBe("");
});

test("自建服务下点应用内链接，地址里的 service 一直保留", async ({ page }) => {
  site = await startAccountSite();
  const account = await createTestAccount(await site.service.d1());
  await signInAs(page, site.service, account.sessionToken);
  const service = site.service.origin.origin;

  await page.goto(deviceUrl(site, "ABCD2345").href);
  await expect(page.getByRole("heading", { name: "短码已失效" })).toBeVisible();
  await page.getByRole("link", { name: "查看我的电脑" }).click();
  await expect(page.getByRole("heading", { name: "我的电脑" })).toBeVisible();
  let url = new URL(page.url());
  expect(url.pathname).toBe("/");
  expect(url.searchParams.get("service")).toBe(service);

  await page.getByRole("button", { name: "退出登录" }).click();
  await expect(page.getByRole("heading", { name: "登录 Sigo" })).toBeVisible();
  url = new URL(page.url());
  expect(url.pathname).toBe("/login");
  expect(url.searchParams.get("service")).toBe(service);
  // 服务没换：登录页底部仍是这台自建服务。
  await expect(page.getByRole("contentinfo")).toContainText(`服务器 · ${site.service.origin.host}`);
});

test("带非法 service 的地址给出明确提示，不白屏", async ({ page }) => {
  site = await startAccountSite();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  for (const path of [
    "/?service=not-a-url",
    "/login?service=ftp%3A%2F%2Frelay.example.com",
    "/device?service=https%3A%2F%2Frelay.example.com%2Fsigo&user_code=ABCD2345",
  ]) {
    await page.goto(new URL(path, site.webOrigin).href);
    await expect(page.getByRole("heading", { name: "打开 Sigo" })).toBeVisible();
    await expect(page.getByRole("main")).toContainText("缺少有效的服务参数");
  }
  expect(errors).toEqual([]);
});
