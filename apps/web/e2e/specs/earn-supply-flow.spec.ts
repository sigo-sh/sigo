import { expect, test } from "../fixtures/test";

/**
 * 场景：Earn 的 global/row Supply 共用可访问 dialog，并区分 exact 与 full wire intent。
 * 前置：manual account、USDC spot available=10、Supply reserve/user state 已知、TradingReady。
 * 动作：row 入口先输超余额（按钮 Insufficient Funds 置灰），再 exact Supply 1；global 入口随后点 MAX 做 full Supply。
 * 断言：invalid 零写；exact 携 numeric token + canonical string；pending 零重复；full amount=null；
 *       两次 confirmed ack 都刷新 borrowLend user/reserve 与 Spot balances，并显示成功 toast；
 *       Spot available 归零后行内 Supply 按官方置灰。
 * 安全/清理：/exchange 全由密闭网 mock 接管，不产生真实 Supply 或资金变化，无需清理。
 */
let spotAvailable = "10";
let supplied = "10";
let exchangeCount = 0;
let accountReadCount = 0;
let reserveReadCount = 0;
let balanceReadCount = 0;
function createGate(): { readonly promise: Promise<void>; readonly release: () => void } {
  let release: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

let exactGate = createGate();
let abstractionMode = "disabled";

test.use({
  hlMock: {
    info: {
      userAbstraction: () => abstractionMode,
      spotClearinghouseState: () => {
        balanceReadCount += 1;
        return {
          balances: [{ coin: "USDC", token: 0, total: spotAvailable, hold: "0", entryNtl: "0" }],
        };
      },
      borrowLendUserState: () => {
        accountReadCount += 1;
        return {
          tokenToState: [
            [
              0,
              {
                borrow: { basis: "0", value: "0" },
                supply: { basis: "10", value: supplied },
              },
            ],
          ],
          health: "healthy",
          healthFactor: null,
        };
      },
      allBorrowLendReserveStates: () => {
        reserveReadCount += 1;
        return [
          [
            0,
            {
              supplyYearlyRate: "0.001",
              borrowYearlyRate: "0.05",
              oraclePx: "1",
              ltv: "0",
              totalSupplied: "1000",
              totalBorrowed: "100",
            },
          ],
        ];
      },
    },
    exchange: async (action) => {
      exchangeCount += 1;
      if (action.amount === "1") {
        await exactGate.promise;
        spotAvailable = "9";
        supplied = "11";
      } else {
        spotAvailable = "0";
        supplied = "20";
      }
      return { status: "ok", response: { type: "default" } };
    },
  },
});

test("Earn → row exact → global MAX/full → 权威状态刷新", async ({ page }) => {
  spotAvailable = "10";
  supplied = "10";
  exchangeCount = 0;
  accountReadCount = 0;
  reserveReadCount = 0;
  balanceReadCount = 0;
  exactGate = createGate();
  abstractionMode = "disabled";

  await page.goto("/en-US/earn?tab=lend");
  await expect(page.getByTestId("earn-lend-tab")).toBeVisible();
  await page.getByTestId("supply-action-0").click();
  await expect(page.getByRole("dialog", { name: "Supply to Earn" })).toBeVisible();
  await expect(page.getByTestId("supply-max")).toHaveText("MAX: 10.00000000 USDC");

  await page.getByPlaceholder("Amount").fill("11");
  await expect(page.getByTestId("supply-confirm")).toHaveText("Insufficient Funds");
  await expect(page.getByTestId("supply-confirm")).toBeDisabled();
  expect(exchangeCount).toBe(0);

  const beforeExactAccount = accountReadCount;
  const beforeExactReserve = reserveReadCount;
  const beforeExactBalance = balanceReadCount;
  const exactRequest = page.waitForRequest((request) => {
    if (!/\/exchange$/.test(request.url())) return false;
    const body = request.postDataJSON() as { action?: { type?: string; amount?: string | null } };
    return body.action?.type === "borrowLend" && body.action.amount === "1";
  });
  await page.getByPlaceholder("Amount").fill("01.0000");
  await page.getByTestId("supply-confirm").click();
  const exactBody = (await exactRequest).postDataJSON() as {
    action: { type: string; operation: string; token: number; amount: string | null };
    expiresAfter?: number;
  };
  expect(exactBody.action).toMatchObject({
    type: "borrowLend",
    operation: "supply",
    token: 0,
    amount: "1",
  });
  expect(exactBody.expiresAfter).toBeGreaterThan(Date.now());
  await expect(page.getByTestId("supply-confirm")).toBeDisabled();
  await page
    .getByTestId("supply-confirm")
    .evaluate((element) => (element as HTMLButtonElement).click());
  expect(exchangeCount).toBe(1);
  exactGate.release();

  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Supplied USDC" }).last(),
  ).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Supply to Earn" })).toBeHidden();
  expect(accountReadCount).toBeGreaterThan(beforeExactAccount);
  expect(reserveReadCount).toBeGreaterThan(beforeExactReserve);
  expect(balanceReadCount).toBeGreaterThan(beforeExactBalance);

  const beforeFullAccount = accountReadCount;
  const beforeFullReserve = reserveReadCount;
  const beforeFullBalance = balanceReadCount;
  await page.getByTestId("earn-global-supply").click();
  await expect(page.getByTestId("supply-max")).toHaveText("MAX: 9.00000000 USDC");
  await page.getByTestId("supply-max").click();
  await expect(page.getByPlaceholder("Amount")).toHaveValue("9.00000000");
  const fullRequest = page.waitForRequest((request) => {
    if (!/\/exchange$/.test(request.url())) return false;
    const body = request.postDataJSON() as { action?: { type?: string; amount?: string | null } };
    return body.action?.type === "borrowLend" && body.action.amount === null;
  });
  await page.getByTestId("supply-confirm").click();
  const fullBody = (await fullRequest).postDataJSON() as {
    action: { type: string; operation: string; token: number; amount: string | null };
  };
  expect(fullBody.action).toMatchObject({
    type: "borrowLend",
    operation: "supply",
    token: 0,
    amount: null,
  });
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Supplied USDC" }).last(),
  ).toBeVisible();
  expect(exchangeCount).toBe(2);
  await expect(page.getByRole("dialog", { name: "Supply to Earn" })).toBeHidden();
  await expect.poll(() => accountReadCount).toBeGreaterThan(beforeFullAccount);
  await expect.poll(() => reserveReadCount).toBeGreaterThan(beforeFullReserve);
  await expect.poll(() => balanceReadCount).toBeGreaterThan(beforeFullBalance);

  // 官方：Spot available ≤ 0 ⇒ 行内 Supply 置灰（ADR-0165 Earn Action Eligibility）。
  await expect(page.getByTestId("supply-action-0")).toBeDisabled();

  spotAvailable = "5";
  abstractionMode = "unifiedAccount";
  await page.reload();
  await expect(page.getByTestId("earn-lend-tab")).toBeVisible();
  // Unified 同样支持手动 Supply；只打开入口，不增加第三笔资金写入。
  await expect(page.getByTestId("earn-global-supply")).toBeEnabled();
  await expect(page.getByTestId("supply-action-0")).toBeEnabled();
  await page.getByTestId("supply-action-0").click();
  await expect(page.getByRole("dialog", { name: "Supply to Earn" })).toBeVisible();
  expect(exchangeCount).toBe(2);
});
