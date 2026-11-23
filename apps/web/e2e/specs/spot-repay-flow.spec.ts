import { expect, test } from "../fixtures/test";

/**
 * 场景：非 Portfolio Margin（Unified）账户的 Trade Balances 按 token index 走 borrowLend 偿还当前借款
 *       （ADR-0165：与 Earn 同一资格判定；Portfolio Margin 的 Repay 是卖币还款，SIGLA-1003）。
 * 前置：USDC 有 2 债务、HYPE 为零债务，确定性身份已进入 TradingReady。
 * 动作：打开 Balances，验证无债务行，先输超 MAX 金额，再提交 1.25 USDC 部分偿还；
 *       另一条用例走 MAX 全额偿还。弹窗与 Earn 页共用同一 RepayDialog（SIGLA-1000）。
 * 断言：无债务/超 MAX 零写请求（按钮 Insufficient Funds）；唯一 borrowLend action 携 numeric token=0、
 *       canonical amount 与 expiresAfter；MAX 走协议全额表示 `amount: null`（不拿展示债务顶替）；
 *       成功后 toast "Repaid USDC"、真实 refetch borrowLendUserState + spotClearinghouseState；全额清零后行内 Repay 消失。
 * 安全/清理：HL /exchange 全由密闭网 mock 接管，不产生真实借款或资金变化，无需清理。
 */
let debtValue = "2";
let exchangeCount = 0;
let borrowStateReadCount = 0;
let balanceReadCount = 0;

test.use({
  hlMock: {
    info: {
      userAbstraction: "unifiedAccount",
      spotClearinghouseState: () => {
        balanceReadCount += 1;
        return {
          balances: [
            { coin: "USDC", token: 0, total: "10", hold: "0", entryNtl: "0" },
            { coin: "HYPE", token: 1105, total: "1", hold: "0", entryNtl: "0" },
          ],
        };
      },
      borrowLendUserState: () => {
        borrowStateReadCount += 1;
        return {
          tokenToState: [
            [
              0,
              {
                borrow: { basis: debtValue, value: debtValue },
                supply: { basis: "0", value: "0" },
              },
            ],
            [
              1105,
              {
                borrow: { basis: "0", value: "0" },
                supply: { basis: "0", value: "0" },
              },
            ],
          ],
          health: "healthy",
          healthFactor: null,
        };
      },
    },
    exchange: (action) => {
      // 只有还款才动债务：本页其他签名写（授权 / 下单）没有 amount 字段，
      // 不加这道过滤会把它们当成全额偿还、静默毁掉两条用例的前置债务。
      if (action.type !== "borrowLend") return { status: "ok", response: { type: "default" } };
      exchangeCount += 1;
      // 协议全额偿还（amount:null）清零，部分偿还留下余额，供刷新后的断言分辨两条路径。
      debtValue = action.amount === null ? "0" : "0.75";
      return { status: "ok", response: { type: "default" } };
    },
  },
});

test("Balances → Repay 校验 → 唯一签名提交 → 权威状态刷新", async ({ page }) => {
  debtValue = "2";
  exchangeCount = 0;
  borrowStateReadCount = 0;
  balanceReadCount = 0;
  await page.goto("/en-US/trade/BTC");
  await page.getByTestId("tab-balances").click();

  await expect(page.getByRole("columnheader", { name: "Repay" })).toBeVisible();
  await expect(page.getByTestId("repay-action-1105")).toHaveCount(0);
  expect(exchangeCount).toBe(0);

  await page.getByTestId("repay-action-0").click();
  await expect(page.getByRole("dialog", { name: "Repay" })).toBeVisible();
  await expect(page.getByTestId("repay-total-borrowed")).toHaveText("2.00000000 USDC");
  // MAX = min(borrowed + 10^-wei, Spot available)。
  await expect(page.getByTestId("repay-max")).toHaveText("MAX: 2.00000001 USDC");
  await page.getByTestId("repay-amount").fill("3");
  await expect(page.getByTestId("repay-confirm")).toHaveText("Insufficient Funds");
  await expect(page.getByTestId("repay-confirm")).toBeDisabled();
  expect(exchangeCount).toBe(0);

  const beforeBorrowRefresh = borrowStateReadCount;
  const beforeBalanceRefresh = balanceReadCount;
  const exchangeRequest = page.waitForRequest((request) => {
    if (!/\/exchange$/.test(request.url())) return false;
    const body = request.postDataJSON() as { action?: { type?: string } };
    return body.action?.type === "borrowLend";
  });
  await page.getByTestId("repay-amount").fill("01.2500");
  await page.getByTestId("repay-confirm").click();

  const body = (await exchangeRequest).postDataJSON() as {
    action: { type: string; operation: string; token: number; amount: string | null };
    expiresAfter?: number;
  };
  expect(body.action).toMatchObject({
    type: "borrowLend",
    operation: "repay",
    token: 0,
    amount: "1.25",
  });
  // 四动作统一 15s expiresAfter（SIGLA-1000，Repay 以前缺）。
  expect(body.expiresAfter).toBeGreaterThan(Date.now());
  expect(exchangeCount).toBe(1);
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Repaid USDC" }).last(),
  ).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Repay" })).toBeHidden();
  await expect.poll(() => borrowStateReadCount).toBeGreaterThan(beforeBorrowRefresh);
  await expect.poll(() => balanceReadCount).toBeGreaterThan(beforeBalanceRefresh);
  await page.getByTestId("repay-action-0").click();
  await expect(page.getByTestId("repay-total-borrowed")).toHaveText("0.75000000 USDC");
});

test("Max 全额偿还提交协议 amount:null 并刷新出已确认的零债务", async ({ page }) => {
  debtValue = "2";
  exchangeCount = 0;
  borrowStateReadCount = 0;
  balanceReadCount = 0;
  await page.goto("/en-US/trade/BTC");
  await page.getByTestId("tab-balances").click();

  await page.getByTestId("repay-action-0").click();
  await expect(page.getByTestId("repay-total-borrowed")).toHaveText("2.00000000 USDC");

  const beforeBorrowRefresh = borrowStateReadCount;
  const beforeBalanceRefresh = balanceReadCount;
  const exchangeRequest = page.waitForRequest((request) => {
    if (!/\/exchange$/.test(request.url())) return false;
    const body = request.postDataJSON() as { action?: { type?: string } };
    return body.action?.type === "borrowLend";
  });
  await page.getByTestId("repay-max").click();
  await page.getByTestId("repay-confirm").click();

  const body = (await exchangeRequest).postDataJSON() as {
    action: { type: string; operation: string; token: number; amount: string | null };
  };
  expect(body.action).toMatchObject({
    type: "borrowLend",
    operation: "repay",
    token: 0,
    amount: null,
  });
  expect(exchangeCount).toBe(1);
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Repaid USDC" }).last(),
  ).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Repay" })).toBeHidden();
  await expect.poll(() => borrowStateReadCount).toBeGreaterThan(beforeBorrowRefresh);
  await expect.poll(() => balanceReadCount).toBeGreaterThan(beforeBalanceRefresh);
  // 清零是权威读回来的已确认值：无债 ⇒ 行内 Repay 消失。
  await expect(page.getByTestId("repay-action-0")).toHaveCount(0);
});
