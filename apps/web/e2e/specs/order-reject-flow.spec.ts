import { PERPS_ORDER_TYPE_TEST_ID } from "../../src/pages/trade/orderTypeTestIds";
import { expect, test } from "../fixtures/test";
import { load, scenarios, type WsFrame } from "../mocks/recordings";

/**
 * 下单被拒的错误 UX（确定性层）。
 * 拒绝原文归一（`classifyReject`/`formatReject`）在 hook 层有测；此处抓**只在浏览器现形**的
 * 一层——「归一后的错误有没有渲染成 error toast、表单是否保持可用、有没有产生幽灵持仓」——
 * 是 toast 渲染 + ErrorBoundary + 表单状态的整链，低层抓不到。
 *
 * mock 照 HL 真实拒绝形状：`/exchange` 回 200，`response.data.statuses[0].error`（**非** HTTP
 * 错误码）——这是 app `PerpsExchangeRepository.applyStatus` 真正解码的路径。
 */
const REJECT_MSG =
  "A newly introduced Hyperliquid rejection reason remains fully readable even when this notification wraps across multiple lines. asset=4";
const EXPECTED_REJECT_MSG =
  "A newly introduced Hyperliquid rejection reason remains fully readable even when this notification wraps across multiple lines.";

interface ClearinghouseStateFixture {
  assetPositions: unknown[];
}

interface ClearinghouseWsFixture {
  readonly channel: "clearinghouseState";
  readonly data: { readonly clearinghouseState: ClearinghouseStateFixture };
}

// 默认录制带一笔真实 ETH 多仓（SIGLA-1304）：本 spec 断言「拒单不产生幽灵持仓」，
// 必须先把账户清成零持仓基线。注意交易页 Positions 面板实际吃的是 WS
// `allDexsClearinghouseState`（一条订阅覆盖全部 Perp DEX，见
// `usePerpsDexPositions.ts` 文档字符串），不是单 dex 的 `clearinghouseState`——
// 只改后者页面仍会显示默认录制的 ETH 仓。两个 channel + /info 都要覆盖，
// 从录制克隆后只清 assetPositions，margin 摘要等字段保持原样。
const account = scenarios.accountWithPositions();
const emptyInfo = structuredClone(account.info) as ClearinghouseStateFixture;
emptyInfo.assetPositions = [];
const emptyWs = structuredClone(account.ws) as ClearinghouseWsFixture;
emptyWs.data.clearinghouseState.assetPositions = [];
const emptyAllDexsWs = {
  channel: "allDexsClearinghouseState" as const,
  data: { user: "", clearinghouseStates: [["", emptyInfo] as const] },
};

test.use({
  viewport: { width: 1920, height: 1170 },
  hlMock: {
    info: { clearinghouseState: emptyInfo },
    ws: { clearinghouseState: emptyWs, allDexsClearinghouseState: emptyAllDexsWs },
    exchange: async (action) => {
      if (action.type === "order") {
        await new Promise((resolve) => setTimeout(resolve, 7_500));
        return {
          status: "ok",
          response: { type: "order", data: { statuses: [{ error: REJECT_MSG }] } },
        };
      }
      // 其余（onboarding 早已完成，一般不会走到）回默认 ok
      return { status: "ok", response: { type: "default" } };
    },
  },
});

test(
  "市价买单被 HL 拒绝：出 error toast + 表单保活 + 无幽灵持仓",
  { tag: "@smoke" },
  async ({ page, hlMockHandle }) => {
    await page.goto("/en-US/trade/BTC");

    const panel = page.getByTestId("create-order-panel");
    await expect(panel).toBeVisible();

    await page.getByTestId(PERPS_ORDER_TYPE_TEST_ID.market).click();
    await page.getByTestId("size-input").fill("0.001");

    const submitOrder = page.getByTestId("submit-order");
    await expect(submitOrder).toBeEnabled();
    await submitOrder.click();

    // 二次确认（fixture pin confirmBeforeOrder=true）
    const confirm = page.getByTestId("confirm-submit");
    await expect(confirm).toBeVisible();
    await confirm.click();

    // 1) loading 不继承普通终态的 7 秒 duration，请求未落地前持续展示。
    const loadingToast = page.locator('[data-sonner-toast][data-type="loading"]').first();
    await expect(loadingToast).toContainText("Order submitted");
    const loadingObservedAt = await page.evaluate(() => performance.now());
    await page.waitForFunction(
      (observedAt) => performance.now() - observedAt >= 6_500,
      loadingObservedAt,
    );
    await expect(loadingToast).toBeVisible();

    // 2) error toast 出现（sonner data-type=error）——拒单被渲染成错误、未被静默吞掉。
    // 先等 toast 正向出现，再断言 HL 主体原样保留且协议尾巴缺席，避免缺席断言抢跑假绿。
    const errorToast = page.locator('[data-sonner-toast][data-type="error"]').first();
    await expect(errorToast).toBeVisible();
    const terminalObservedAt = await page.evaluate(() => performance.now());
    await expect(errorToast.locator("[data-title]")).toHaveText(EXPECTED_REJECT_MSG);
    await expect(errorToast).not.toContainText("asset=4");

    // 3) 全局 Toaster 契约：桌面尺寸/offset 与官方样本一致，长文案自然换行且不截断。
    const toaster = page.locator("[data-sonner-toaster]");
    const geometry = await toaster.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const title = element.querySelector<HTMLElement>("[data-title]");
      if (!title) return null;
      const titleStyle = window.getComputedStyle(title);
      const lineHeight = Number.parseFloat(titleStyle.lineHeight);
      return {
        width: Math.round(rect.width),
        right: Math.round(window.innerWidth - rect.right),
        bottom: Math.round(window.innerHeight - rect.bottom),
        titleLineCount: Math.round(title.getBoundingClientRect().height / lineHeight),
        titleIsClipped:
          title.scrollWidth > title.clientWidth || title.scrollHeight > title.clientHeight,
      };
    });
    expect(geometry).not.toBeNull();
    expect(geometry?.width).toBe(308);
    expect(geometry?.right).toBe(18);
    expect(geometry?.bottom).toBe(12);
    expect(geometry?.titleLineCount).toBeGreaterThan(1);
    expect(geometry?.titleIsClipped).toBe(false);

    // 4) live region 名字不泄露 Sonner 快捷键；播报语义与手动关闭入口仍在。
    const notificationRegion = page.getByRole("region", { name: "Notifications", exact: true });
    await expect(notificationRegion).toHaveAttribute("aria-live", "polite");
    await expect(notificationRegion).toHaveAttribute("aria-relevant", "additions text");
    await expect(errorToast.getByRole("button", { name: "Close toast" })).toBeEnabled();

    // 5) 普通终态在约 7 秒前仍可见，随后自动退出。
    await page.waitForFunction(
      (observedAt) => performance.now() - observedAt >= 6_500,
      terminalObservedAt,
    );
    await expect(errorToast).toBeVisible();
    await expect(errorToast).toHaveCount(0, { timeout: 1_500 });

    // 6) 无 success toast（拒单不该同时报成功）
    await expect(page.locator('[data-sonner-toast][data-type="success"]')).toHaveCount(0);

    // 7) 表单保活：买入按钮重新可用（size 未被清空成幽灵态）
    // 前面两段 6.5 s 等待足以让静态 mock 的行情过期（SIG-66 行情新鲜度：过期 ⇒ 「Market price is currently
    // unavailable」禁用提交）；真实行情持续推帧，这里补推一轮录制帧模拟「行情仍在流」。
    const fresh: Array<[string, string]> = [
      ["allMids", "ws-allMids.json"],
      ["l2Book", "ws-l2Book-BTC.json"],
      ["activeAssetCtx", "ws-activeAssetCtx-BTC.json"],
    ];
    for (const [channel, file] of fresh) {
      hlMockHandle.emitWs(channel, load<WsFrame>(file) as WsFrame);
    }
    hlMockHandle.emitWs("bbo", {
      channel: "bbo",
      data: {
        coin: "BTC",
        time: Date.now(),
        bbo: [
          { px: "58630.0", sz: "1", n: 1 },
          { px: "58649.0", sz: "1", n: 1 },
        ],
      },
    });
    await expect(submitOrder).toBeEnabled();

    // 8) 无幽灵持仓：注入账户空持仓，拒单后持仓表仍空、也没有任何 BTC 行
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("order-confirm-dialog")).toHaveCount(0);
    await page.getByTestId("tab-positions").click();
    await expect(page.getByTestId("positions-empty")).toBeVisible();
    await expect(page.locator('[data-position-coin="BTC"]')).toHaveCount(0);
  },
);
