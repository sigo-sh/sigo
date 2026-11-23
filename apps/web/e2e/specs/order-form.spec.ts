import { expect, test } from "../fixtures/test";

/**
 * 场景：交易能力就绪时尝试提交空 Size / 空 Limit Price。
 * 前置：DEV_AUTO_AUTH 已到 TradingReady，确认偏好开启。
 * 动作：分别让当前数量与限价为空并点击主 CTA。
 * 断言：空数量 footer 三格 N/A；CTA 可尝试、对应字段进入错误态，但不打开确认框也不发送 order action。
 * 安全/清理：确定性 HL mock；没有真实签名或网络写入。
 */
test("TradingReady 下空字段可尝试但零写入", async ({ page }) => {
  let orderRequestCount = 0;
  page.on("request", (request) => {
    if (!/\/exchange$/.test(request.url())) return;
    const body = request.postDataJSON() as { action?: { type?: string } };
    if (body.action?.type === "order") orderRequestCount += 1;
  });

  await page.goto("/en-US/trade/BTC");

  const panel = page.getByTestId("create-order-panel");
  await expect(panel).toBeVisible();

  // 账户余额来自 mock clearinghouseState（真实 marginSummary shape）
  await expect(page.getByTestId("available-balance")).toContainText("USDC");

  // TradingReady → 默认对齐 HL：先选方向，再点统一提交（非 onboarding gate）
  await expect(page.getByTestId("order-side-selector")).toBeVisible();
  await expect(page.getByTestId("submit-order")).toHaveAttribute("data-side", "buy");

  // 计价口径下拉在场
  await expect(page.getByTestId("basis-select")).toBeVisible();

  const submitOrder = page.getByTestId("submit-order");
  const sizeInput = page.getByTestId("size-input");
  const priceInput = page.getByTestId("price-input");

  // 空 Size 允许尝试，点击后只发布字段反馈。
  await expect(page.getByTestId("order-footer").getByText("N/A", { exact: true })).toHaveCount(3);
  await expect(submitOrder).toBeEnabled();
  await submitOrder.click();
  await expect(sizeInput).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByTestId("order-confirm-dialog")).toHaveCount(0);
  expect(orderRequestCount).toBe(0);

  // 填好 Size、清空 Limit Price 后同样只发布字段反馈。
  await sizeInput.fill("0.001");
  await priceInput.fill("");
  await expect(submitOrder).toBeEnabled();
  await submitOrder.click();
  await expect(priceInput).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByTestId("order-confirm-dialog")).toHaveCount(0);
  expect(orderRequestCount).toBe(0);
});

/** 空仓账户已读完成：RO 的 Max 已知为零，百分比应清当前档旧值（SIGLA-1162）。 */
for (const basis of ["size", "value", "margin"] as const) {
  test(`RO 无仓点百分比清空 ${basis} 旧输入，失焦后滑杆比例归零`, async ({ page }) => {
    let orderRequestCount = 0;
    page.on("request", (request) => {
      if (!/\/exchange$/.test(request.url())) return;
      const body = request.postDataJSON() as { action?: { type?: string } };
      if (body.action?.type === "order") orderRequestCount += 1;
    });
    await page.goto("/en-US/trade/BTC");
    await expect(page.getByTestId("available-balance")).toContainText("USDC");
    await page.getByTestId("reduce-only-checkbox").click();
    await expect(page.getByTestId("reduce-only-checkbox")).toBeChecked();

    await page.getByTestId("basis-select").click();
    await page.getByTestId(`basis-${basis}`).click();
    for (const ratio of ["100", "50", "0"]) {
      await page.getByTestId("size-input").fill("1");
      await page.getByTestId("size-percent-input").fill("");
      await page.getByTestId("size-percent-input").fill(ratio);
      await expect(page.getByTestId("size-input")).toHaveValue("");
      await page.getByTestId("size-input").click();
      await expect(page.getByTestId("size-percent-input")).toHaveValue("0");
    }

    // 派生值已经是 0；重复点击 thumb / Home 仍应提交清空意图。
    const slider = page.getByTestId("create-order-panel").getByRole("slider");
    await page.getByTestId("size-input").fill("1");
    await expect(slider).toHaveAttribute("aria-valuenow", "0");
    await slider.click({ button: "right" });
    await expect(page.getByTestId("size-input")).toHaveValue(
      { size: "1", value: "1.00", margin: "1.00" }[basis],
    );
    await slider.click();
    await expect(page.getByTestId("size-input")).toHaveValue("");
    await page.getByTestId("size-input").fill("1");
    await slider.press("Home");
    await expect(page.getByTestId("size-input")).toHaveValue("");
    await expect(page.getByTestId("order-confirm-dialog")).toHaveCount(0);
    expect(orderRequestCount).toBe(0);
  });
}

/** 普通单 Max 为正：pointerup 读取新比例，不能把 50% / 100% 的反填误清（SIGLA-1162）。 */
test("普通单点击滑杆 50% / 100% 保留正数量且零写入", async ({ page }) => {
  let orderRequestCount = 0;
  page.on("request", (request) => {
    if (!/\/exchange$/.test(request.url())) return;
    const body = request.postDataJSON() as { action?: { type?: string } };
    if (body.action?.type === "order") orderRequestCount += 1;
  });
  await page.goto("/en-US/trade/BTC");
  await expect(page.getByTestId("available-balance")).toContainText("USDC");
  const panel = page.getByTestId("create-order-panel");
  const track = panel.locator('[data-slot="slider-track"]');
  const size = page.getByTestId("size-input");
  const trackWidth = await track.evaluate((element) => element.getBoundingClientRect().width);

  await track.click({ position: { x: trackWidth / 2, y: 1 } });
  await expect(panel.getByRole("slider")).toHaveAttribute("aria-valuenow", "50");
  await expect(size).not.toHaveValue("");
  await expect(size).not.toHaveValue("0");
  await track.click({ position: { x: trackWidth - 0.25, y: 1 } });
  await expect(panel.getByRole("slider")).toHaveAttribute("aria-valuenow", "100");
  await expect(size).not.toHaveValue("");
  await expect(size).not.toHaveValue("0");
  await expect(page.getByTestId("order-confirm-dialog")).toHaveCount(0);
  expect(orderRequestCount).toBe(0);
});
