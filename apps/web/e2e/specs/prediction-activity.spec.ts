import { expect, test } from "../fixtures/prediction";
import {
  BTC_EVENT,
  CRYPTO_SURFACE_EVENTS,
  ELECTION_EVENT,
  UPDOWN_SIBLING_EVENTS,
} from "../mocks/predictionMock";

const ELECTION_URL = "/en-US/prediction/markets/who-wins-the-election";
const BTC_URL = "/en-US/prediction/markets/will-btc-hit-100k";
const UPDOWN_URL = "/en-US/prediction/markets/btc-up-or-down-today";

function eventId(event: Record<string, unknown>): string {
  return String(event["id"]);
}

function activityRow(
  index: number,
  options: { readonly asset: string; readonly title: string; readonly size?: number },
): Record<string, unknown> {
  return {
    proxyWallet: `0x${String(index + 1).padStart(40, "0")}`,
    side: index % 2 === 0 ? "BUY" : "SELL",
    asset: options.asset,
    size: options.size ?? index + 1,
    price: 1,
    timestamp: 1_786_100_704 - index,
    title: options.title,
    outcome: "Yes",
    name: `activity-maker-${index}`,
    pseudonym: `Activity Maker ${index}`,
    profileImage: "",
    transactionHash: `0x${(index + 1).toString(16).padStart(64, "0")}`,
  };
}

const ELECTION_ROWS = Array.from({ length: 13 }, (_, index) =>
  activityRow(index, {
    asset: ["2001", "2002", "2003"][index % 3]!,
    title: ["Alice market", "Bob market", "Carol market"][index % 3]!,
    size: index === 10 ? 150 : index + 1,
  }),
);

/**
 * 场景：普通 multi-market Activity。
 * 前置：13 条 event-scoped REST 成交，首屏 10 条。
 * 动作：进入 Activity、滚动续页并切 market/minimum amount。
 * 断言：13 行全部可达，筛选只保留 Bob 且满足金额的行。
 * 安全/清理：全动态网络 mock，无外部写入。
 */
test.describe("普通 event Activity", () => {
  test.use({
    predictionMock: { eventTrades: { [eventId(ELECTION_EVENT)]: ELECTION_ROWS } },
  });

  test("首屏、串行滚动与筛选组成同一条官方参考旅程", async ({ page }) => {
    await page.goto(ELECTION_URL);
    await page.getByRole("tab", { name: "Activity" }).click();

    await expect(page.getByTestId("prediction-activity-row")).toHaveCount(10);
    await page.getByTestId("prediction-activity-sentinel").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("prediction-activity-row")).toHaveCount(13);

    await page.getByRole("combobox", { name: "Market" }).selectOption("m-bob");
    await page.getByRole("combobox", { name: "Minimum amount" }).selectOption("100");
    await expect(page.getByTestId("prediction-activity-row")).toHaveCount(1);
    await expect(page.getByTestId("prediction-activity-row")).toContainText("Bob market");
  });
});

/**
 * 场景：Activity REST 失败。
 * 前置：当前 event 的 `/trades?eventId=…` 恒 502。
 * 动作：进入 Activity。
 * 断言：出现可重试失败态，绝不伪装成正常空态。
 * 安全/清理：全动态网络 mock，无外部写入。
 */
test.describe("Activity 上游失败", () => {
  test.use({
    predictionMock: { failEventTradeEventIds: [eventId(BTC_EVENT)] },
  });

  test("失败不等于空", async ({ page }) => {
    await page.goto(BTC_URL);
    await page.getByRole("tab", { name: "Activity" }).click();

    const failure = page.getByTestId("prediction-activity-error");
    await expect(failure).toContainText("Couldn't load activity.", { timeout: 20_000 });
    await expect(failure.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(page.getByTestId("prediction-activity-empty")).toHaveCount(0);
  });
});

/**
 * 场景：UpDown event window 切换。
 * 前置：锚窗与 prev-2 各有可区分的 event-scoped REST 行。
 * 动作：在 Activity 打开时点击 prev-2 chip。
 * 断言：URL 切换后旧窗口行立即归零并进入加载态；新窗口正向行随后出现。
 * 安全/清理：全动态网络 mock，无外部写入。
 */
test.describe("UpDown Activity generation", () => {
  const events = [...CRYPTO_SURFACE_EVENTS, ...UPDOWN_SIBLING_EVENTS];
  const previousEvent = events.find((event) => event["slug"] === "btc-up-or-down-prev-2")!;
  test.use({
    predictionMock: {
      events,
      slowEventSlugs: ["btc-up-or-down-prev-2"],
      eventTrades: {
        [eventId(CRYPTO_SURFACE_EVENTS[0]!)]: [
          activityRow(40, { asset: "9001", title: "anchor-window-activity" }),
        ],
        [eventId(previousEvent)]: [
          activityRow(41, { asset: "9011", title: "previous-window-activity" }),
        ],
      },
    },
  });

  test("切窗后不保留旧行", async ({ page }) => {
    await page.goto(UPDOWN_URL);
    await page.getByRole("tab", { name: "Activity" }).click();
    await expect(page.getByTestId("prediction-activity")).toContainText("anchor-window-activity");

    await page.locator('[data-testid="instance-chip"][data-slug="btc-up-or-down-prev-2"]').click();
    await expect(page).toHaveURL(/\/prediction\/markets\/btc-up-or-down-prev-2$/);
    await expect(page.getByTestId("prediction-activity-row")).toHaveCount(0);
    await expect(page.getByRole("status", { name: "Loading activity…" })).toBeVisible();
    await expect(page.getByTestId("prediction-activity")).toContainText("previous-window-activity");
    await expect(page.getByTestId("prediction-activity")).not.toContainText(
      "anchor-window-activity",
    );
  });
});
