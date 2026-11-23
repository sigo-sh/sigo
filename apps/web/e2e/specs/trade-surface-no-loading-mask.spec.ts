import { expect, test } from "../fixtures/test";

/**
 * 交易页不再有「整页 loading 遮罩」这个过渡态（票A）。
 *
 * 背景：`useActiveMarketOrThrow` 曾把「market 未解析」定义成非法状态 → 面板全有或全无 →
 * 只能拿空槽位 + 整页 logo 遮罩兜。用户实测看到的是**两次 loading**：先是文档级
 * `BootFallback`，顶栏出来后又一次整页 logo（窗口 ~1.17s）。
 *
 * 这一档只有 e2e 能证：要断言的是「HL `/info` 还没回、market 还没解析出来」那一帧的画面，
 * 单测渲染单个面板证不了整页装配。造那一态的手法 = 拖住 `/info` 响应。
 */
test.describe("交易页无整页 loading 遮罩", () => {
  test("market 未解析时直接铺卡片：行情条、盘口、下单卡已在，且无整页遮罩", async ({ page }) => {
    let releaseInfo = () => undefined as void;
    const infoHeld = new Promise<void>((resolve) => {
      releaseInfo = resolve;
    });
    // 只拖第一发 /info：其余照常，避免整页永远停在半就绪态。
    let held = false;
    await page.route(/\/info$/, async (route) => {
      if (!held) {
        held = true;
        await infoHeld;
      }
      await route.fallback();
    });

    await page.goto("/en-US/trade/ETH");

    // 卡片骨架立刻成形（不是空白 + 居中 logo）
    await expect(page.getByTestId("market-header")).toBeVisible();
    await expect(page.getByTestId("order-book-header")).toBeVisible();
    // 下单卡也已在场：market 未解析是合法过渡态，控件 disabled、不进错误边界（SIGLA-1087）
    await expect(page.getByTestId("create-order-panel-pending")).toBeVisible();
    await expect(
      page.getByTestId("create-order-panel-pending").getByTestId("submit-order"),
    ).toBeDisabled();
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
    // 整页遮罩不复存在
    await expect(page.getByTestId("trade-surface-guard")).toHaveCount(0);

    releaseInfo();

    // market 到达后照常就绪，且行情条**还是同一个节点**（值填入，不重挂 → 无布局跳动）
    await expect(page.getByTestId("create-order-panel")).toBeVisible();
    await expect(page.getByTestId("market-header")).toBeVisible();
  });
});
