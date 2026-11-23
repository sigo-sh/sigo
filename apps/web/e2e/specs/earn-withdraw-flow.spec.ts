import { expect, test } from "../fixtures/test";

/**
 * 场景：Earn 行内 Withdraw 区分 partial 与 full wire intent。
 * 前置：manual account、USDC supplied=10.00557979、reserve/Spot balance 已知、TradingReady。
 * 动作：先输超 Available To Withdraw（按钮 Insufficient Funds 置灰），再 partial Withdraw 1；随后点 MAX 做 full Withdraw。
 * 断言：invalid 零写；partial 携 numeric token + canonical string；pending 零重复；full amount=null；
 *       两次 confirmed ack 都刷新 borrowLend user/reserve 与 Spot balances，并显示成功反馈；
 *       供应归零后行内 Withdraw 按官方置灰。
 * 安全/清理：/exchange 全由密闭网 mock 接管，不产生真实 Withdraw 或资金变化，无需清理。
 */
let supplied = "10.00557979";
let spotAvailable = "10";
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

let partialGate = createGate();

test.use({
  hlMock: {
    info: {
      userAbstraction: "disabled",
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
                supply: { basis: supplied, value: supplied },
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
        await partialGate.promise;
        supplied = "9.00557979";
        spotAvailable = "11";
      } else {
        supplied = "0";
        spotAvailable = "20.00557979";
      }
      return { status: "ok", response: { type: "default" } };
    },
  },
});

test("Earn row → partial → MAX/full → 权威状态刷新", async ({ page }) => {
  supplied = "10.00557979";
  spotAvailable = "10";
  exchangeCount = 0;
  accountReadCount = 0;
  reserveReadCount = 0;
  balanceReadCount = 0;
  partialGate = createGate();

  await page.goto("/en-US/earn?tab=lend");
  await expect(page.getByTestId("earn-lend-tab")).toBeVisible();
  // 官方页头有 Withdraw（SIGLA-998）；有供给 ⇒ 可用。
  await expect(page.getByTestId("earn-global-withdraw")).toBeEnabled();
  await page.getByTestId("withdraw-action-0").click();
  await expect(page.getByRole("dialog", { name: "Withdraw" })).toBeVisible();
  await expect(page.getByTestId("withdraw-max")).toHaveText("MAX: 10.00557979 USDC");
  await expect(page.getByTestId("withdraw-total-supplied")).toHaveText("10.00557979 USDC");
  await expect(page.getByTestId("withdraw-available")).toHaveText("10.00557979 USDC");

  await page.getByPlaceholder("Amount").fill("11");
  await expect(page.getByTestId("withdraw-confirm")).toHaveText("Insufficient Funds");
  await expect(page.getByTestId("withdraw-confirm")).toBeDisabled();
  expect(exchangeCount).toBe(0);

  const beforePartialAccount = accountReadCount;
  const beforePartialReserve = reserveReadCount;
  const beforePartialBalance = balanceReadCount;
  const partialRequest = page.waitForRequest((request) => {
    if (!/\/exchange$/.test(request.url())) return false;
    const body = request.postDataJSON() as { action?: { type?: string; amount?: string | null } };
    return body.action?.type === "borrowLend" && body.action.amount === "1";
  });
  await page.getByPlaceholder("Amount").fill("01.0000");
  await page.getByTestId("withdraw-confirm").click();
  const partialBody = (await partialRequest).postDataJSON() as {
    action: { type: string; operation: string; token: number; amount: string | null };
    expiresAfter?: number;
  };
  expect(partialBody.action).toMatchObject({
    type: "borrowLend",
    operation: "withdraw",
    token: 0,
    amount: "1",
  });
  expect(partialBody.expiresAfter).toBeGreaterThan(Date.now());
  await expect(page.getByTestId("withdraw-confirm")).toBeDisabled();
  await page
    .getByTestId("withdraw-confirm")
    .evaluate((element) => (element as HTMLButtonElement).click());
  expect(exchangeCount).toBe(1);
  partialGate.release();

  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Withdrew USDC" }).last(),
  ).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Withdraw" })).toBeHidden();
  expect(accountReadCount).toBeGreaterThan(beforePartialAccount);
  expect(reserveReadCount).toBeGreaterThan(beforePartialReserve);
  expect(balanceReadCount).toBeGreaterThan(beforePartialBalance);

  const beforeFullAccount = accountReadCount;
  const beforeFullReserve = reserveReadCount;
  const beforeFullBalance = balanceReadCount;
  await page.getByTestId("withdraw-action-0").click();
  await expect(page.getByTestId("withdraw-max")).toHaveText("MAX: 9.00557979 USDC");
  await page.getByTestId("withdraw-max").click();
  await expect(page.getByPlaceholder("Amount")).toHaveValue("9.00557979");
  const fullRequest = page.waitForRequest((request) => {
    if (!/\/exchange$/.test(request.url())) return false;
    const body = request.postDataJSON() as { action?: { type?: string; amount?: string | null } };
    return body.action?.type === "borrowLend" && body.action.amount === null;
  });
  await page.getByTestId("withdraw-confirm").click();
  const fullBody = (await fullRequest).postDataJSON() as {
    action: { type: string; operation: string; token: number; amount: string | null };
  };
  expect(fullBody.action).toMatchObject({
    type: "borrowLend",
    operation: "withdraw",
    token: 0,
    amount: null,
  });
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Withdrew USDC" }).last(),
  ).toBeVisible();
  expect(exchangeCount).toBe(2);
  // 上一笔 partial 的 "Withdrew USDC" toast 可能仍在屏，toast 可见不代表本笔回读已完成 ⇒ poll（同 supply spec）。
  await expect.poll(() => accountReadCount).toBeGreaterThan(beforeFullAccount);
  await expect.poll(() => reserveReadCount).toBeGreaterThan(beforeFullReserve);
  await expect.poll(() => balanceReadCount).toBeGreaterThan(beforeFullBalance);
  // 官方：该 token supply.value ≤ 0 ⇒ 行内 Withdraw 置灰（ADR-0165 Earn Action Eligibility）。
  await expect(page.getByTestId("withdraw-action-0")).toBeDisabled();
  expect(exchangeCount).toBe(2);
});
