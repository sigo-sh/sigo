import { expect, test } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import type { TestService } from "../../apps/relay/test/service.ts";
import { routeGitHub, startAccountSite, type AccountSite } from "./account-fixture.ts";

// Web 账号登录：独立托管的 Web 站点 + 本地 Worker（账号服务），GitHub 由替身扮演，不走真实 OAuth。

let site: AccountSite | undefined;
let service: TestService | undefined;

test.afterEach(async () => {
  await site?.dispose();
  site = undefined;
  service = undefined;
});

async function start(github: ReturnType<typeof fakeGitHub>) {
  site = await startAccountSite({ github });
  service = site.service;
  return site.entry;
}

test("Web 用 GitHub 登录后看到空的「我的电脑」，刷新仍保持登录，退出后会话失效", async ({
  page,
}) => {
  const github = fakeGitHub();
  const entry = await start(github);
  await routeGitHub(page, github);

  await page.goto(entry);
  await expect(page.getByRole("heading", { name: "登录 Herdbeat" })).toBeVisible();
  await expect(page.getByRole("button", { name: "使用 Google 继续" })).toBeVisible();
  await page.getByRole("button", { name: "使用 GitHub 继续" }).click();

  await expect(page.getByRole("heading", { name: "我的电脑" })).toBeVisible();
  await expect(page.getByRole("banner")).toContainText("Ada Lovelace");
  await expect(page.getByRole("region", { name: "电脑列表" })).toHaveText(
    "还没有电脑挂到这个账号。",
  );
  // 一次性 token 不留在地址栏。
  expect(new URL(page.url()).hash).toBe("");

  await page.reload();
  await expect(page.getByRole("heading", { name: "我的电脑" })).toBeVisible();
  const token = await page.evaluate(
    (key) => localStorage.getItem(key),
    `herdbeat-account:${service!.origin.origin}`,
  );
  expect(token).toBeTruthy();

  await page.getByRole("button", { name: "退出登录" }).click();
  await expect(page.getByRole("heading", { name: "登录 Herdbeat" })).toBeVisible();
  const session = await service!.fetch("/api/auth/get-session", {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(await session.json()).toBeNull();
  await page.reload();
  await expect(page.getByRole("heading", { name: "登录 Herdbeat" })).toBeVisible();
});

test("在 GitHub 取消授权后回到登录页并提示重试", async ({ page }) => {
  const github = fakeGitHub();
  const entry = await start(github);
  await routeGitHub(page, github, false);

  await page.goto(entry);
  await page.getByRole("button", { name: "使用 GitHub 继续" }).click();
  await expect(page.getByText("登录没有完成，请重试。")).toBeVisible();
  await expect(page.getByRole("heading", { name: "登录 Herdbeat" })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
});
