import { expect, test } from "../fixtures/test";
import { expectSuccessToast } from "../helpers";
import { scenarios } from "../mocks/recordings";

interface AssetPositionFixture {
  readonly type: string;
  readonly position: {
    readonly coin: string;
    readonly szi: string;
    readonly leverage: { readonly type: string; readonly value: number };
    readonly entryPx: string;
    readonly positionValue: string;
    readonly unrealizedPnl: string;
    readonly returnOnEquity: string;
    readonly liquidationPx: string | null;
    readonly marginUsed: string;
    readonly maxLeverage: number;
    readonly cumFunding: {
      readonly allTime: string;
      readonly sinceOpen: string;
      readonly sinceChange: string;
    };
  };
}

interface ClearinghouseStateFixture {
  assetPositions: AssetPositionFixture[];
}

interface ClearinghouseWsFixture {
  readonly channel: "clearinghouseState";
  readonly data: { readonly clearinghouseState: ClearinghouseStateFixture };
}

const account = scenarios.accountWithPositions();
const info = structuredClone(account.info) as ClearinghouseStateFixture;
const ws = structuredClone(account.ws) as ClearinghouseWsFixture;
const btcPosition: AssetPositionFixture = {
  type: "oneWay",
  position: {
    coin: "BTC",
    szi: "-0.001",
    leverage: { type: "cross", value: 20 },
    entryPx: "58000",
    positionValue: "58.6345",
    unrealizedPnl: "-0.6345",
    returnOnEquity: "-0.1082",
    liquidationPx: null,
    marginUsed: "2.931725",
    maxLeverage: 40,
    cumFunding: { allTime: "0", sinceOpen: "0", sinceChange: "0" },
  },
};
info.assetPositions.push(btcPosition);
ws.data.clearinghouseState.assetPositions.push(structuredClone(btcPosition));

test.use({
  hlMock: {
    info: { clearinghouseState: info },
    ws: { clearinghouseState: ws },
  },
});

test("Portfolio Close All：确认后一次提交两币 reduce-only Gtc 批量单", async ({ page }) => {
  const orderRequests: string[] = [];
  page.on("request", (request) => {
    if (!/\/exchange$/.test(request.url())) return;
    try {
      const payload = request.postDataJSON() as { readonly action?: { readonly type?: string } };
      if (payload.action?.type === "order") orderRequests.push(request.postData() ?? "");
    } catch {
      // 非 JSON 请求不属于 HL exchange action。
    }
  });

  await page.goto("/en-US/portfolio");
  await expect(page.getByRole("heading", { name: "Portfolio" })).toBeVisible();
  await page.getByTestId("tab-positions").click();
  await expect(page.getByTestId("positions-close-all")).toHaveCount(1);
  await page.getByTestId("positions-close-all").click();

  await expect(page.getByTestId("close-all-dialog")).toBeVisible();
  await expect(page.getByTestId("close-all-mode-market")).toBeChecked();
  await page.getByTestId("close-all-mode-limit-at-mid").click();
  await expect(page.getByTestId("close-all-submit")).toContainText("Confirm Limit Close at Mid");

  const orderRequest = page.waitForRequest((request) => {
    if (!/\/exchange$/.test(request.url())) return false;
    try {
      return (request.postDataJSON() as { action?: { type?: string } }).action?.type === "order";
    } catch {
      return false;
    }
  });
  await page.getByTestId("close-all-submit").click();

  const payload = (await orderRequest).postDataJSON() as {
    readonly action: {
      readonly grouping: string;
      readonly orders: ReadonlyArray<{
        readonly a: number;
        readonly r: boolean;
        readonly t: { readonly limit?: { readonly tif?: string } };
      }>;
    };
  };
  expect(payload.action.grouping).toBe("na");
  expect(payload.action.orders).toHaveLength(2);
  expect(payload.action.orders.every(({ r }) => r)).toBe(true);
  expect(payload.action.orders.every(({ t }) => t.limit?.tif === "Gtc")).toBe(true);
  expect(payload.action.orders.map(({ a }) => a).sort((a, b) => a - b)).toEqual([3, 4]);

  await expectSuccessToast(page);
  expect(orderRequests).toHaveLength(1);
});
