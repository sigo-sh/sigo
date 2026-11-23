import { expect, test } from "../fixtures/test";
import { scenarios } from "../mocks/recordings";

/**
 * 写路径浏览器旅程：市价平仓（确定性层）。
 * payload 形状低层已覆盖（`usePositionCloseAction.test.tsx` / `orderPlacement.integration`）；此处抓
 * **只在浏览器现形**的一层——「注入带持仓账户 → `positions-view` 渲染出行 → `pos-close-market`
 * → `market-close-dialog` 二次确认 → `/exchange` 真发出 reduce-only order」——持仓表装配 +
 * 平仓 dialog + signer + 请求触发的整链。录制持仓是 ETH（全仓 liq=null，图表守卫已修）。
 */
const account = scenarios.accountWithPositions();

test.use({
  hlMock: {
    info: { clearinghouseState: account.info },
    ...(account.ws ? { ws: { clearinghouseState: account.ws } } : {}),
  },
});

test(
  "平仓：持仓表点 Market → 确认 → /exchange reduce-only order + 成功反馈",
  { tag: "@smoke" },
  async ({ page }) => {
    // 录制持仓是 ETH——导航到该 coin，持仓行才在当前市场
    await page.goto("/en-US/trade/ETH");

    await page.getByTestId("tab-positions").click();
    await expect(page.getByTestId("positions-view")).toBeVisible();

    // 市价平仓按钮（持仓行内）
    const closeBtn = page.getByTestId("pos-close-market").first();
    await expect(closeBtn).toBeVisible();
    await closeBtn.click();

    // 市价平仓弹窗（confirmBeforeClose 默认在，不靠 app 默认漂移）
    await expect(page.getByTestId("market-close-dialog")).toBeVisible();
    const submit = page.getByTestId("market-close-submit");
    await expect(submit).toBeEnabled();

    // 捕获真正的平仓 /exchange 请求（order + reduce-only）
    const orderReqP = page.waitForRequest((req) => {
      if (!/\/exchange$/.test(req.url())) return false;
      try {
        return (req.postDataJSON() as { action?: { type?: string } })?.action?.type === "order";
      } catch {
        return false;
      }
    });

    await submit.click();

    const body = (await orderReqP).postDataJSON() as {
      action: { orders: Array<{ r: boolean; t: { limit?: { tif?: string } } }> };
    };
    expect(body.action.orders.length, "至少提交一单").toBeGreaterThan(0);
    const order = body.action.orders[0]!;
    expect(order.r, "平仓单 r=true（只减仓）").toBe(true);
    expect(order.t.limit?.tif, "市价平仓走 FrontendMarket").toBe("FrontendMarket");
  },
);

test("平仓弹窗可切 Chase，切换后价格改为只读展示", { tag: "@smoke" }, async ({ page }) => {
  await page.goto("/en-US/trade/ETH");
  await page.getByTestId("tab-positions").click();
  await page.getByTestId("pos-close-limit").first().click();

  await expect(page.getByTestId("limit-close-price-input")).toBeVisible();
  await page.getByRole("combobox", { name: "Close mode" }).click();
  await page.getByTestId("close-mode-chase").click();
  await expect(page.getByTestId("limit-close-price-input")).toHaveCount(0);
  await expect(page.getByTestId("chase-close-price")).toBeVisible();
});

test(
  "平仓：持仓表点 Trailing → Confirm → /exchange trailingStop（reduceOnly + 方向取反）",
  { tag: "@smoke" },
  async ({ page }) => {
    // 录制持仓是 ETH **多仓** 0.01 ⇒ 平仓方向应取反为卖出（`isBuy: false`），且 reduceOnly 恒 true。
    await page.goto("/en-US/trade/ETH");

    await page.getByTestId("tab-positions").click();
    await expect(page.getByTestId("positions-view")).toBeVisible();

    await page.getByTestId("pos-close-trailing").first().click();
    await expect(page.getByTestId("trailing-close-dialog")).toBeVisible();

    const submit = page.getByTestId("trailing-close-submit");
    // 回撤未填 ⇒ 提交被拦（官方对空回撤不拦，我方明确阻断，见 CONTEXT「Trailing Stop」词条）。
    await expect(submit).toBeDisabled();
    await page.getByTestId("trailing-close-retracement-preset-10").click();
    await expect(submit).toBeEnabled();

    const trailingReqP = page.waitForRequest((req) => {
      if (!/\/exchange$/.test(req.url())) return false;
      try {
        return (
          (req.postDataJSON() as { action?: { type?: string } })?.action?.type === "trailingStop"
        );
      } catch {
        return false;
      }
    });

    await submit.click();

    const body = (await trailingReqP).postDataJSON() as {
      action: {
        isBuy: boolean;
        reduceOnly: boolean;
        sz: string;
        retracement: { pct?: string; px?: string };
        activationPx: string | null;
      };
    };
    expect(body.action.reduceOnly, "持仓入口恒 reduce-only（官方无 Reduce Only 勾选框）").toBe(
      true,
    );
    expect(body.action.isBuy, "多仓平仓方向取反为卖出").toBe(false);
    expect(body.action.sz, "默认预填满仓").toBe("0.01");
    expect(body.action.retracement.pct, "`%` 档带百分号且恰 4 位小数").toBe("10.0000%");
    expect(body.action.activationPx, "未勾 Activation Price ⇒ null").toBeNull();
  },
);

test.describe("NeedsEnableTrading", { tag: "@smoke" }, () => {
  test.use({
    hlMock: {
      info: { clearinghouseState: account.info, extraAgents: [] },
      ...(account.ws ? { ws: { clearinghouseState: account.ws } } : {}),
    },
  });

  test("未开启交易时 Market 平仓只打开统一说明窗且不触发旧写路径", async ({ page }) => {
    let orderRequests = 0;
    page.on("request", (request) => {
      if (!/\/exchange$/.test(request.url())) return;
      try {
        const body = request.postDataJSON() as { action?: { type?: string } };
        if (body.action?.type === "order") orderRequests += 1;
      } catch {
        // 非 JSON 写请求不是本断言关注的旧下单 mutation。
      }
    });

    await page.goto("/en-US/trade/BTC");
    await page.getByTestId("tab-positions").click();
    await expect(page.getByTestId("positions-view")).toBeVisible();

    const closeMarket = page.getByTestId("pos-close-market").first();
    await closeMarket.click();
    // 模态层已接管 pointer 后，用 DOM click 模拟第二个并发入口意图；宿主仍必须保持单例。
    await closeMarket.evaluate((element) => {
      if (element instanceof HTMLElement) element.click();
    });

    await expect(page.getByTestId("enable-trading-explainer")).toHaveCount(1);
    await expect(page.getByTestId("enable-trading-explainer")).toBeVisible();
    await expect(page.getByTestId("market-close-dialog")).toHaveCount(0);
    expect(orderRequests).toBe(0);
  });
});
