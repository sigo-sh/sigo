import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures/test";

/**
 * 场景：Earn 页 Borrow → partial Repay → MAX Repay 全链路装配（SIGLA-1000，ADR-0165）。
 * 前置：manual account、testnet（Borrow 网络闸只在 testnet 开）、1 HYPE 抵押供给、USDC 借款 10、
 *       USDC Spot available 299.64、reserve 已知、TradingReady。
 * 动作：行内 Borrow 先输超 Max Borrow（Insufficient Funds），再点 MAX 借到上限；Borrow 表行内 Repay
 *       partial 1.25；页头 Repay 点 MAX 全额还清。
 * 断言：invalid 零写；Borrow MAX 发界面量化后的显式额度，Repay MAX 发 `amount: null`，partial 发 canonical string；
 *       三笔都带 expiresAfter；成功 toast "Borrowed USDC" / "Repaid USDC"；每笔都回读 borrowLend
 *       user/reserve 与 Spot balances；还清后页头 Repay 按官方置灰。
 * 安全/清理：/exchange 全由密闭网 mock 接管，不产生真实借贷或资金变化，无需清理。
 */
const USDC = 0;
const HYPE = 1105;
let debt = "10";
let spotUsdc = "299.64";
let exchangeCount = 0;
let accountReadCount = 0;
let reserveReadCount = 0;
let balanceReadCount = 0;

test.use({
  hlMock: {
    info: {
      userAbstraction: "disabled",
      spotClearinghouseState: () => {
        balanceReadCount += 1;
        return {
          balances: [{ coin: "USDC", token: USDC, total: spotUsdc, hold: "0", entryNtl: "0" }],
        };
      },
      borrowLendUserState: () => {
        accountReadCount += 1;
        return {
          tokenToState: [
            [USDC, { borrow: { basis: debt, value: debt }, supply: { basis: "0", value: "0" } }],
            [HYPE, { borrow: { basis: "0", value: "0" }, supply: { basis: "1", value: "1" } }],
          ],
          health: "healthy",
          healthFactor: debt === "0" ? null : "4.7404",
        };
      },
      allBorrowLendReserveStates: () => {
        reserveReadCount += 1;
        return [
          [
            USDC,
            {
              supplyYearlyRate: "0.001",
              borrowYearlyRate: "0.05",
              oraclePx: "1",
              ltv: "0",
              totalSupplied: "1000",
              totalBorrowed: "100",
            },
          ],
          [
            HYPE,
            {
              supplyYearlyRate: "0",
              borrowYearlyRate: "0",
              oraclePx: "72.93",
              ltv: "0.65",
              totalSupplied: "10",
              totalBorrowed: "0",
            },
          ],
        ];
      },
    },
    exchange: (action) => {
      if (action.type !== "borrowLend") return { status: "ok", response: { type: "default" } };
      exchangeCount += 1;
      if (action.operation === "borrow") {
        // null = 借到上限：1 × 72.93 × 0.65 = 47.4045 总借款。
        debt = "47.4045";
        spotUsdc = "337.0445";
      } else if (action.amount === null) {
        spotUsdc = String(Number(spotUsdc) - Number(debt));
        debt = "0";
      } else {
        debt = "46.1545";
        spotUsdc = "335.7945";
      }
      return { status: "ok", response: { type: "default" } };
    },
  },
});

type BorrowLendBody = {
  readonly action: {
    readonly type: string;
    readonly operation: string;
    readonly token: number;
    readonly amount: string | null;
  };
  readonly expiresAfter?: number;
};

function nextBorrowLend(page: Page) {
  return page.waitForRequest((request) => {
    if (!/\/exchange$/.test(request.url())) return false;
    const body = request.postDataJSON() as { action?: { type?: string } };
    return body.action?.type === "borrowLend";
  });
}

function readCounts() {
  return { account: accountReadCount, reserve: reserveReadCount, balance: balanceReadCount };
}

async function expectRefreshedSince(before: ReturnType<typeof readCounts>) {
  await expect.poll(() => accountReadCount).toBeGreaterThan(before.account);
  await expect.poll(() => reserveReadCount).toBeGreaterThan(before.reserve);
  await expect.poll(() => balanceReadCount).toBeGreaterThan(before.balance);
}

test("Earn Borrow MAX → partial Repay → MAX Repay → 权威状态刷新", async ({ page }) => {
  debt = "10";
  spotUsdc = "299.64";
  exchangeCount = 0;
  await page.addInitScript(() => localStorage.setItem("sigla.network", "testnet"));

  await page.goto("/en-US/earn?tab=lend");
  await expect(page.getByTestId("earn-lend-tab")).toBeVisible();
  await expect(page.getByTestId("earn-global-borrow")).toBeEnabled();

  // ── Borrow ──
  await page.getByTestId("borrow-action-0").click();
  await expect(page.getByRole("dialog", { name: "Borrow" })).toBeVisible();
  // Max Borrow = 1 × 72.93 × 0.65 − 10 = 37.4045。
  await expect(page.getByTestId("borrow-max")).toHaveText("MAX: 37.40450000 USDC");
  await page.getByTestId("borrow-amount").fill("40");
  await expect(page.getByTestId("borrow-confirm")).toHaveText("Insufficient Funds");
  await expect(page.getByTestId("borrow-confirm")).toBeDisabled();
  expect(exchangeCount).toBe(0);

  let before = readCounts();
  let request = nextBorrowLend(page);
  await page.getByTestId("borrow-max").click();
  await page.getByTestId("borrow-confirm").click();
  let body = (await request).postDataJSON() as BorrowLendBody;
  expect(body.action).toMatchObject({
    type: "borrowLend",
    operation: "borrow",
    token: USDC,
    amount: "37.4045",
  });
  expect(body.expiresAfter).toBeGreaterThan(Date.now());
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Borrowed USDC" }).last(),
  ).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Borrow" })).toBeHidden();
  await expectRefreshedSince(before);

  // ── partial Repay（Borrow 表行内）──
  await page.getByTestId("repay-action-0").click();
  await expect(page.getByRole("dialog", { name: "Repay" })).toBeVisible();
  await expect(page.getByText("Repay borrows from your USDC available balance.")).toBeVisible();
  await expect(page.getByTestId("repay-total-borrowed")).toHaveText("47.40450000 USDC");
  await expect(page.getByTestId("repay-max")).toHaveText("MAX: 47.40450001 USDC");
  before = readCounts();
  request = nextBorrowLend(page);
  await page.getByPlaceholder("Amount to Repay").fill("01.2500");
  await page.getByTestId("repay-confirm").click();
  body = (await request).postDataJSON() as BorrowLendBody;
  expect(body.action).toMatchObject({ operation: "repay", token: USDC, amount: "1.25" });
  expect(body.expiresAfter).toBeGreaterThan(Date.now());
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Repaid USDC" }).last(),
  ).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Repay" })).toBeHidden();
  await expectRefreshedSince(before);

  // ── MAX Repay（页头）──
  await page.getByTestId("earn-global-repay").click();
  await expect(page.getByTestId("repay-total-borrowed")).toHaveText("46.15450000 USDC");
  before = readCounts();
  request = nextBorrowLend(page);
  await page.getByTestId("repay-max").click();
  await page.getByTestId("repay-confirm").click();
  body = (await request).postDataJSON() as BorrowLendBody;
  expect(body.action).toMatchObject({ operation: "repay", token: USDC, amount: null });
  await expectRefreshedSince(before);
  expect(exchangeCount).toBe(3);
  // 官方：无借款 ⇒ 页头 Repay 置灰。
  await expect(page.getByTestId("earn-global-repay")).toBeDisabled();
});
