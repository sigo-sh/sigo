import type { Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/test";
import { installBotThreadMock } from "../mocks/botThreadMock";
import { installStrategyMock, MOCK_SCRIPT_ID } from "../mocks/strategyMock";

/**
 * 规则视图与直接编辑的装配旅程（SIG-210）：策略页 How it trades 列出规则 → Edit rules 进编辑页 → 改参数后保存成新版本并回到策略页；
 * 本地校验不过时列出全部问题、不发请求，点问题选中出问题的地方。后端是确定性 mock：users 会话与 Bot 读面同
 * `strategy-deployment-assembly`，strategy 读面用 `strategyMock`，版本详情与存新版本在本文件里认领（后注册的路由优先）。只验装配，
 * 编辑语义（写时复制、孤儿参数、问题映射）在 `contexts/strategy` 的 rule-editor 单测里。
 */

const STRATEGY_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):8789\//;
const NOW = Date.parse("2026-11-10T08:00:00Z");

/** 官方 RSI 抄底模板的结构化定义。 */
const DEFINITION = {
  schemaVersion: 1,
  parameters: [
    { id: "length", title: "RSI length", kind: "int", defval: 14, minval: 2, maxval: 100 },
    { id: "oversold", title: "Oversold level", kind: "float", defval: 30, minval: 1, maxval: 50 },
    { id: "exit", title: "Exit level", kind: "float", defval: 50, minval: 10, maxval: 90 },
  ],
  observations: [
    { id: "close", label: "Close", kind: "price", field: "close" },
    {
      id: "rsi",
      label: "RSI",
      kind: "indicator",
      indicator: "rsi",
      source: { kind: "observation", id: "close" },
      length: { kind: "parameter", id: "length" },
    },
  ],
  rules: {
    entryExit: [
      {
        id: "buy-dip",
        name: "RSI crosses below oversold",
        condition: {
          kind: "cross",
          direction: "below",
          left: { kind: "observation", id: "rsi" },
          right: { kind: "parameter", id: "oversold" },
        },
        action: {
          kind: "open",
          direction: "long",
          entryId: "long",
          size: { kind: "percent_of_equity", value: 50 },
        },
      },
      {
        id: "exit-recovery",
        name: "RSI crosses above the exit level",
        condition: {
          kind: "cross",
          direction: "above",
          left: { kind: "observation", id: "rsi" },
          right: { kind: "parameter", id: "exit" },
        },
        action: { kind: "close", entryId: "long" },
      },
    ],
  },
};

const structuredVersion = (id: string, number: number, definition: unknown) => ({
  id,
  scriptId: MOCK_SCRIPT_ID,
  number,
  createdAt: NOW - (3 - number) * 86_400_000,
  dslVersion: 11,
  origin: { kind: "user" },
  params: [
    { kind: "int", title: "RSI length", defval: 14, minval: 2, maxval: 100 },
    { kind: "float", title: "Oversold level", defval: 30, minval: 1, maxval: 50 },
    { kind: "float", title: "Exit level", defval: 50, minval: 10, maxval: 90 },
  ],
  provenance: { kind: "user" },
  source: "",
  definition,
});

/** 版本详情一律给结构化定义；存新版本记下请求体，回 v3。 */
async function installRuleMock(page: Page): Promise<{ readonly posts: unknown[] }> {
  const posts: unknown[] = [];
  await page.route(STRATEGY_ORIGIN, async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "GET" && path.startsWith("/v1/versions/")) {
      const id = path.slice("/v1/versions/".length);
      return route.fulfill({ json: { version: structuredVersion(id, 2, DEFINITION) } });
    }
    if (request.method() === "POST" && path === `/v1/scripts/${MOCK_SCRIPT_ID}/versions`) {
      const body = request.postDataJSON() as { readonly definition: unknown };
      posts.push(body);
      return route.fulfill({
        status: 201,
        json: {
          version: structuredVersion("33333333-3333-4333-8333-333333333333", 3, body.definition),
        },
      });
    }
    return route.fallback();
  });
  return { posts };
}

test.describe("规则视图与直接编辑", () => {
  test.beforeEach(async ({ page }) => {
    // 同 strategy-deployment-assembly：社交收件箱的 WS 与群头拉取与本旅程无关
    await page.routeWebSocket(/\/api\/social\/v1\/inbox\/socket/, () => undefined);
    await page.route("**/api/social/v1/inbox/group-heads**", (route) =>
      route.fulfill({ json: { groups: [], at: new Date().toISOString() } }),
    );
    await installBotThreadMock(page, { bots: [] });
    await installStrategyMock(page);
  });

  test("How it trades 列出规则；改参数后保存成新版本并回到策略页", async ({ page }) => {
    const mock = await installRuleMock(page);
    await page.goto(`/en-US/strategies/${MOCK_SCRIPT_ID}`);
    const how = page.getByTestId("strategy-how-it-trades");
    await expect(how.getByTestId("strategy-rule")).toHaveCount(2);
    await expect(how).toContainText("Entry & exit rules");
    await expect(how).toContainText("RSI crosses below oversold");
    await expect(how).toContainText("Open long");

    await how.getByTestId("strategy-edit-rules").click();
    await expect(page).toHaveURL(/\/strategies\/[^/]+\/edit$/);
    const save = page.getByTestId("rule-editor-save");
    await expect(save).toHaveText("Save as v3");
    await expect(save).toBeDisabled();
    await expect(page.getByTestId("rule-row")).toHaveCount(2);

    const length = page.getByTestId("rule-parameter-input").first();
    await length.fill("20");
    await expect(page.getByTestId("rule-editor-page")).toContainText("Unsaved changes");
    await save.click();
    await expect(page.getByText("Saved as v3")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/strategies/${MOCK_SCRIPT_ID}$`));
    expect(mock.posts).toHaveLength(1);
    const saved = mock.posts[0] as { definition: { parameters: { id: string; defval: number }[] } };
    expect(saved.definition.parameters.find(({ id }) => id === "length")?.defval).toBe(20);
  });

  test("本地校验不过：列出全部问题、不发请求，点问题选中出问题的地方", async ({ page }) => {
    const mock = await installRuleMock(page);
    await page.goto(`/en-US/strategies/${MOCK_SCRIPT_ID}/edit`);
    await page.getByTestId("rule-condition-select").first().click();
    await expect(page.getByTestId("rule-condition-panel")).toBeVisible();
    await page.getByTestId("rule-aside-close").click();

    await page.getByTestId("rule-condition-value").first().fill("");
    await page.getByTestId("rule-editor-save").click();
    const problems = page.getByTestId("rule-editor-problems");
    await expect(problems).toContainText("1 problem to fix before saving");
    // 阈值是参数：清空后问题挂在参数上，点它回到参数总表
    await expect(problems).toContainText("Oversold level · Enter a number");
    expect(mock.posts).toHaveLength(0);

    await page.getByTestId("rule-condition-select").first().click();
    await expect(page.getByTestId("rule-condition-panel")).toBeVisible();
    await problems.getByRole("button").first().click();
    await expect(page.getByTestId("rule-aside-parameters")).toBeVisible();
  });
});
