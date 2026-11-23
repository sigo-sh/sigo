/**
 * SIGLA-1729：匿名账户菜单 → 主动精确查找 → 稳定 ID 主页与刷新。
 * 真实 router / users HTTP adapter / React Query；外部公开 HTTP 是唯一替身。
 * 关闭 DEV_AUTO_AUTH，走 public-users config，保证访客无需钱包或用户登录即可浏览。
 */
import { expect, test } from "../fixtures/test";

const USER = {
  userId: "user-a",
  username: "alice",
  displayName: null,
  avatar: { kind: "preset", id: "default" },
  followerCount: 7,
  followingCount: 3,
  bio: null,
  joinedAt: "2026-01-05T00:00:00Z",
};

test("非法分享路径显示明确错误并保留返回入口，不跳转交易页", async ({ page }) => {
  await page.goto("/users/user-a/extra");
  await expect(page.getByTestId("public-user-link-error")).toBeVisible();
  await expect(page).toHaveURL(/\/users\/link-error$/);
  await page.reload();
  await expect(page.getByTestId("public-user-link-error")).toBeVisible();
  await page.goto("/users/");
  await expect(page.getByTestId("public-user-link-error")).toBeVisible();
  await expect(page.getByTestId("public-user-link-back")).toBeVisible();
});

// SIGLA-1733：无 locale 的分享链接直达、刷新、改名稳定性及剪贴板边界。
test("稳定分享链接可由访客直接打开、复制和刷新，改名后仍是同一用户", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  let username = "alice";
  const requests: string[] = [];
  await page.route("**/api/user/v1/users/user-a", async (route) => {
    requests.push(route.request().method());
    expect(route.request().headers()["authorization"]).toBeUndefined();
    await route.fulfill({ json: { ...USER, username } });
  });
  await page.goto("/users/user-a");
  await expect(page.getByTestId("public-user-username")).toHaveText("@alice");
  // 分享入口在「更多」菜单（SIGLA-2089）；无 Web Share 时回落复制链接。
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await page.getByTestId("public-user-more").click();
  await page.getByTestId("public-user-share-menu").click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("https://testnet.sigla.pro/users/user-a");
  username = "renamed";
  await page.reload();
  await expect(page.getByTestId("public-user-username")).toHaveText("@renamed");
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await page.getByTestId("public-user-more").click();
  await page.getByTestId("public-user-share-menu").click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("https://testnet.sigla.pro/users/user-a");
  await expect(page.getByTestId("pairing-login-dialog")).toHaveCount(0);
  expect(requests).toEqual(["GET", "GET"]);
});

test("直接打开不存在的稳定 ID 不回退本人主页", async ({ page }) => {
  await page.route("**/api/user/v1/users/missing-user", (route) =>
    route.fulfill({ status: 404, json: {} }),
  );
  await page.goto("/en-US/users/missing-user");
  await expect(page.getByTestId("public-user-error-not-found")).toBeVisible();
  await expect(page.getByTestId("public-user-name")).toHaveCount(0);
  await expect(page).toHaveURL(/\/users\/missing-user$/);
});

// SIGLA-1732：访客从计数进入两类列表，分页局部失败重试与稳定 ID 连续浏览。
test("公开列表分页失败保留内容，重试去重并继续浏览另一用户", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const bob = {
    ...USER,
    userId: "user-b",
    username: "bob",
    displayName: "A long public name that wraps on narrow screens",
  };
  const charlie = { ...USER, userId: "user-c", username: "charlie" };
  const followedAt = "2026-10-29T00:00:00.000Z";
  const nextPages = [
    { status: 503, json: {} },
    {
      status: 200,
      json: {
        items: [
          { user: bob, followedAt },
          { user: charlie, followedAt },
        ],
        nextCursor: null,
      },
    },
  ];
  const requests: { path: string; authorization: string | undefined }[] = [];
  await page.route("**/api/user/v1/users/**", async (route) => {
    const url = new URL(route.request().url());
    requests.push({
      path: url.pathname + url.search,
      authorization: route.request().headers()["authorization"],
    });
    const responses: Record<string, { status: number; json: unknown }> = {
      "/api/user/v1/users/user-a": { status: 200, json: USER },
      "/api/user/v1/users/user-c": { status: 200, json: charlie },
      "/api/user/v1/users/user-a/following?limit=20": {
        status: 200,
        json: { items: [{ user: bob, followedAt }], nextCursor: "opaque_cursor" },
      },
      "/api/user/v1/users/user-a/following?limit=20&cursor=opaque_cursor": nextPages[0]!,
      "/api/user/v1/users/user-c/followers?limit=20": {
        status: 200,
        json: { items: [], nextCursor: null },
      },
    };
    const response = responses[url.pathname + url.search] ?? { status: 404, json: {} };
    await route.fulfill(response);
    // 下一页失败后第二次请求才返回已确认的末页。
    nextPages.splice(0, Number(url.searchParams.has("cursor")));
  });
  await page.goto("/en-US/users/user-a");
  await page.getByTestId("public-user-following-list").click();
  await expect(page).toHaveURL(/\/users\/user-a\/following$/);
  await expect(page.getByTestId("public-user-list-user-b")).toContainText("@bob");
  await page.getByTestId("public-user-list-more").click();
  await expect(page.getByTestId("public-user-list-page-error")).toBeVisible();
  await expect(page.getByTestId("public-user-list-user-b")).toBeVisible();
  await page.getByTestId("public-user-list-more").click();
  await expect(page.getByTestId("public-user-list-end")).toBeVisible();
  await expect(page.getByTestId("public-user-list-user-b")).toHaveCount(1);
  await page.getByTestId("public-user-list-user-c").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("public-user-username")).toHaveText("@charlie");
  await page.getByTestId("public-user-followers-list").click();
  await expect(page).toHaveURL(/\/users\/user-c\/followers$/);
  await expect(page.getByTestId("public-user-list-empty")).toBeVisible();
  await expect(page.getByTestId("public-user-list-page")).not.toContainText("0x");
  await page.reload();
  await expect(page.getByTestId("public-user-list-empty")).toBeVisible();
  expect(requests.every((request) => request.authorization === undefined)).toBe(true);
  expect(requests.filter((request) => request.path.includes("cursor="))).toHaveLength(2);
  await expect(page.getByTestId("pairing-login-dialog")).toHaveCount(0);
});

// SIGLA-2110：任意 HL 地址都有交易员页；命中公开用户时落个人主页；Leaderboard 行可点进交易员页。
const TRADER_ADDRESS = "0x00000000000000000000000000000000000000aa";

function traderLeaderboardRows() {
  const performance = [
    ["day", { pnl: "100", roi: "0.01", vlm: "10000000" }],
    ["week", { pnl: "200", roi: "0.02", vlm: "10000000" }],
    ["month", { pnl: "300", roi: "0.03", vlm: "10000000" }],
    ["allTime", { pnl: "400", roi: "0.04", vlm: "10000000" }],
  ];
  return [
    {
      ethAddress: TRADER_ADDRESS,
      accountValue: "100000",
      windowPerformances: performance,
      prize: 0,
      displayName: "Lao Gan Ma",
    },
    {
      ethAddress: "0x00000000000000000000000000000000000000bb",
      accountValue: "90000",
      windowPerformances: performance,
      prize: 0,
      displayName: null,
    },
  ];
}

async function routeTraderReads(page: import("@playwright/test").Page, anonymous: boolean) {
  const publicProfile = {
    ...USER,
    userId: "user-a",
    walletAddress: TRADER_ADDRESS,
    bio: null,
    joinedAt: "2026-01-05T00:00:00Z",
  };
  await page.route(/stats-data\.hyperliquid\.xyz\/(Mainnet|Testnet)\/leaderboard/, (route) =>
    route.fulfill({ json: { leaderboardRows: traderLeaderboardRows() } }),
  );
  await page.route("**/api/user/v1/users/by-address/**", (route) =>
    route.fulfill({ json: anonymous ? null : publicProfile }),
  );
  await page.route("**/api/user/v1/users/user-a", (route) =>
    route.fulfill({ json: publicProfile }),
  );
}

test("匿名地址交易员页：榜单名、Not on Sigla、Watch 与交易表现区完成装配", async ({ page }) => {
  await routeTraderReads(page, true);
  // 分享链接不带 locale：直达后补壳路由，地址原样保留。
  await page.goto(`/traders/${TRADER_ADDRESS}`);
  await expect(page).toHaveURL(new RegExp(`/en-US/traders/${TRADER_ADDRESS}$`));
  await expect(page.getByTestId("trader-page")).toBeVisible();
  await expect(page.getByTestId("trader-name")).toHaveText("Lao Gan Ma");
  await expect(page.getByTestId("trader-not-on-sigla")).toHaveText("Not on Sigla");
  await expect(page.getByTestId("trader-copy-address")).toContainText("0x0000…00aa");
  await expect(page.getByTestId("trader-rank")).toContainText("#1");
  await expect(page.getByTestId("trader-watch")).toBeEnabled();
  await page.getByTestId("trader-watch").click();
  await expect(page.getByTestId("trader-watch")).toHaveText("Watching");
  await expect(page.getByTestId("trader-watch")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("trader-watch").click();
  await expect(page.getByTestId("trader-watch")).toHaveText("Watch");
  await expect(page.getByTestId("public-user-ask-bot")).toBeVisible();
  await expect(page.getByTestId("profile-trading")).toBeVisible();
  await expect(page.getByTestId("pairing-login-dialog")).toHaveCount(0);
});

test("交易员地址命中公开用户：replace 到同一交易员的个人主页", async ({ page }) => {
  await routeTraderReads(page, false);
  await page.goto(`/en-US/traders/${TRADER_ADDRESS}`);
  await expect(page).toHaveURL(/\/en-US\/users\/user-a$/);
  await expect(page.getByTestId("public-user-name")).toHaveText("alice");
  await expect(page.getByTestId("trader-card")).toHaveCount(0);
});

test("Leaderboard 行点进交易员页，非法地址给明确错误页", async ({ page }) => {
  await routeTraderReads(page, true);
  await page.goto("/en-US/leaderboard");
  await page.getByRole("row", { name: "Open trader Lao Gan Ma" }).click();
  await expect(page).toHaveURL(new RegExp(`/en-US/traders/${TRADER_ADDRESS}$`));
  await expect(page.getByTestId("trader-name")).toHaveText("Lao Gan Ma");

  await page.goto("/en-US/traders/0x1234");
  await expect(page.getByTestId("trader-link-error")).toBeVisible();
});
