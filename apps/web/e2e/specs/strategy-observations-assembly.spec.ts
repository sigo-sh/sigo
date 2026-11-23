import type { Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/test";
import { installBotThreadMock } from "../mocks/botThreadMock";
import { installStrategyMock } from "../mocks/strategyMock";

/**
 * 观察点库的装配旅程（SIG-211）：策略列表页头 Observations 带「有更新」提示点 → 库页列表 + 详情 + Used by → Update 存成新版本
 *（成功 toast / 校验不过列出全部问题）→ ⋯ View code 只读。后端是确定性 mock：users 会话与 Bot 读面同 `strategy-deployment-assembly`，
 * strategy 读面用 `strategyMock`，观察点库的三个端点在本文件里认领（后注册的路由优先）。只验装配，不验派生口径（在
 * `contexts/strategy` 的 `observationUsage` 单测里）。
 */

const STRATEGY_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):8789\//;
const NOW = Date.parse("2026-11-10T08:00:00Z");

const usage = (
  scriptId: string,
  scriptName: string,
  versionNumber: number,
  revision: number,
  behind: boolean,
  latestVersion: boolean,
) => ({
  scriptId,
  scriptName,
  versionId: `${scriptId}-v${versionNumber}`,
  versionNumber,
  revision,
  behind,
  latestVersion,
  deployments: latestVersion ? [] : [{ deploymentId: "dep-1", mode: "paper", status: "running" }],
});

const VOLUME = {
  id: "obs-volume",
  revision: 3,
  createdAt: NOW - 10 * 86_400_000,
  updatedAt: NOW - 86_400_000,
  provenance: { kind: "user" },
  name: "Volume surge",
  description: "True when volume is more than twice its 20-candle average.",
  output: "boolean",
  inputs: [],
  reads: ["volume", "close"],
  usedBy: [
    usage("script-a", "BTC trend rider", 7, 2, true, true),
    usage("script-a", "BTC trend rider", 6, 1, true, false),
    usage("script-b", "RSI swing", 4, 3, false, true),
  ],
};
const ASIA = {
  ...VOLUME,
  id: "obs-asia",
  revision: 1,
  name: "Asia session",
  description: "True from 00:00 to 08:00 UTC.",
  reads: [],
  usedBy: [],
};
const CODE =
  "// Volume surge\nconst average = ta.sma(volume, 20);\nreturn volume.at(0) > average * 2;";

async function installObservationMock(
  page: Page,
  update: (route: Route) => Promise<void>,
): Promise<{ readonly posts: string[] }> {
  const posts: string[] = [];
  await page.route(STRATEGY_ORIGIN, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "GET" && path === "/observations") {
      return route.fulfill({ json: { observations: [VOLUME, ASIA] } });
    }
    if (request.method() === "GET" && path.startsWith("/observations/")) {
      const item = path.endsWith(ASIA.id) ? ASIA : VOLUME;
      return route.fulfill({
        json: { observation: { ...item, code: CODE, latestRevision: item.revision } },
      });
    }
    if (request.method() === "POST" && path.endsWith("/observation-updates")) {
      posts.push(`${path} ${request.postData() ?? ""}`);
      return update(route);
    }
    return route.fallback();
  });
  return { posts };
}

test.describe("观察点库", () => {
  test.beforeEach(async ({ page }) => {
    // 同 strategy-deployment-assembly：社交收件箱的 WS 与群头拉取与本旅程无关
    await page.routeWebSocket(/\/api\/social\/v1\/inbox\/socket/, () => undefined);
    await page.route("**/api/social/v1/inbox/group-heads**", (route) =>
      route.fulfill({ json: { groups: [], at: new Date().toISOString() } }),
    );
    await installBotThreadMock(page, { bots: [] });
    await installStrategyMock(page);
  });

  test("页头入口带提示点，库页列表 / 详情 / Used by 装得起来，只有落后的最新版本能更新", async ({
    page,
  }) => {
    await installObservationMock(page, (route) => route.fulfill({ status: 500, json: {} }));
    await page.goto("/en-US/strategies");
    const entry = page.getByTestId("strategy-observations");
    await expect(entry).toHaveAccessibleName("Observations, update available");
    await entry.click();
    await expect(page).toHaveURL(/\/strategies\/observations/);

    const rows = page.getByTestId("observation-row");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("observations-list")).toContainText("Update available");
    await expect(page.getByTestId("observations-list")).toContainText("Not used");
    await expect(page.getByTestId("observation-detail")).toContainText("True or false");
    await expect(page.getByTestId("observation-used-by-row")).toHaveCount(3);
    await expect(page.getByTestId("observation-update")).toHaveCount(1);

    await rows.nth(1).click();
    await expect(page).toHaveURL(/id=obs-asia/);
    await expect(page.getByTestId("observation-used-by")).toContainText("No strategy uses it yet.");

    await rows.first().click();
    await page.getByTestId("observation-detail").getByRole("button", { name: "More" }).click();
    await page.getByTestId("observation-view-code").click();
    await expect(page.getByTestId("observation-code-dialog")).toContainText("v3 · read only");
    await expect(page.getByTestId("observation-code-dialog")).toContainText("ta.sma(volume, 20)");
  });

  test("Update：校验不过列出全部问题、什么都没存；成功存成新版本并提示", async ({ page }) => {
    let fail = true;
    const mock = await installObservationMock(page, (route) =>
      fail
        ? route.fulfill({
            status: 422,
            json: {
              error: "INVALID_DEFINITION",
              detail: "Rule enter needs true or false.",
              issues: [
                { code: "type", path: ["rules"], message: "Rule enter needs true or false." },
                { code: "type", path: ["rules"], message: "Rule exit needs true or false." },
              ],
            },
          })
        : route.fulfill({
            json: {
              version: {
                id: "script-a-v8",
                scriptId: "script-a",
                number: 8,
                createdAt: NOW,
                dslVersion: 9,
                source: "",
                compiled: "",
                origin: { kind: "user" },
              },
              updates: [
                { observationId: VOLUME.id, name: VOLUME.name, fromRevision: 2, toRevision: 3 },
              ],
            },
          }),
    );
    await page.goto("/en-US/strategies/observations");
    await page.getByTestId("observation-update").click();
    const dialog = page.getByTestId("observation-update-dialog");
    await expect(dialog).toContainText("Update Volume surge in BTC trend rider?");
    await dialog.getByTestId("observation-update-confirm").click();
    await expect(dialog.getByTestId("observation-update-issues")).toContainText(
      "Rule exit needs true or false.",
    );
    expect(mock.posts).toEqual([
      `/scripts/script-a/observation-updates {"observationIds":["obs-volume"]}`,
    ]);

    fail = false;
    await dialog.getByTestId("observation-update-confirm").click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Saved BTC trend rider as v8")).toBeVisible();
  });
});
