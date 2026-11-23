import { expect, test } from "../fixtures/test";

/**
 * 场景：Orderbook Header 与下单表单共享 Size unit，且与 HL grouping 分别持久化。
 * 前置：确定性 ETH 永续盘口已渲染，浏览器存储为空。
 * 动作：分别从盘口与表单切换单位，选择第二个 grouping option，随后刷新页面。
 * 断言：每次切换都同步两个入口并清空数量；刷新后单位与 grouping 均保持。
 * 安全/清理：纯本地展示偏好，不触发 `/exchange`；Playwright context 随用例销毁。
 */
test.describe("Orderbook Header 偏好", () => {
  test("表单与盘口共用 Size unit，且与 grouping descriptor 独立持久化", async ({ page }) => {
    await page.goto("/en-US/trade/ETH");

    const groupingSelect = page.getByTestId("grouping-select");
    const unitSelect = page.getByTestId("unit-select");
    const basisSelect = page.getByTestId("basis-select");
    const sizeInput = page.getByTestId("size-input");
    await expect(groupingSelect).toBeVisible();
    await expect(unitSelect).toBeVisible();
    await expect(basisSelect).toHaveText(/^ETH/);
    await expect(unitSelect).toHaveText(/^ETH$/);

    await groupingSelect.click();
    const groupingOption = page.getByRole("option").nth(1);
    await expect(groupingOption).toHaveText(/\S/);
    const groupingLabel = (await groupingOption.innerText()).trim();
    await groupingOption.click();

    await sizeInput.fill("1");
    await unitSelect.click();
    await page.getByRole("option", { name: "USDC", exact: true }).click();
    await expect(basisSelect).toHaveText(/^USDC/);
    await expect(sizeInput).toHaveValue("");
    await sizeInput.fill("100");

    await basisSelect.click();
    await page.getByTestId("basis-size").click();
    await expect(unitSelect).toHaveText(/^ETH$/);
    await expect(sizeInput).toHaveValue("");

    await unitSelect.click();
    await page.getByRole("option", { name: "USDC", exact: true }).click();
    await expect(groupingSelect).toHaveText(groupingLabel);
    await expect(unitSelect).toHaveText(/^USDC$/);
    await expect(basisSelect).toHaveText(/^USDC/);

    const preferences = await page.evaluate(() => {
      const key = Object.keys(localStorage).find((candidate) =>
        candidate.startsWith("sigla-hl-book-grouping-v1:"),
      );
      const tradeSettings = JSON.parse(localStorage.getItem("sigla-trade-settings") ?? "{}") as {
        state?: { orderSizeUnit?: unknown };
      };
      return {
        grouping: key === undefined ? null : { key, value: localStorage.getItem(key) },
        orderSizeUnit: tradeSettings.state?.orderSizeUnit,
        legacyOrderSizeUnit: localStorage.getItem("sigla-order-book-size-unit-v1"),
      };
    });
    expect(preferences.grouping?.value).toMatch(/^sig:/);
    expect(preferences.grouping?.value).not.toBe(groupingLabel);
    expect(preferences.orderSizeUnit).toBe("quote");
    expect(preferences.legacyOrderSizeUnit).toBeNull();

    await page.reload();

    await expect(page.getByTestId("grouping-select")).toHaveText(groupingLabel);
    await expect(page.getByTestId("unit-select")).toHaveText(/^USDC$/);
    await expect(page.getByTestId("basis-select")).toHaveText(/^USDC/);
    await expect(page.getByTestId("size-input")).toHaveValue("");
  });
});
