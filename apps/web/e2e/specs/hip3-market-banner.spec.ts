import { expect, test } from "../fixtures/test";
import { acknowledgeHip3Disclaimer } from "../helpers";

/**
 * 场景：HIP-3 头部、抵押币与风险提示穿过真实页面装配，关闭偏好跨刷新保留。
 * 前置：密闭网提供 xyz 的两个 USDC 市场与 ez 的 EZSUSD 市场。
 * 动作：关闭 TSLA 提示并刷新，切 NVDA、ez，切 compact 后再回主 DEX。
 * 断言：头名与 dex/max 徽标正确、完整提示及 Docs 链接正确，关闭按 coin 隔离。
 * 安全/清理：不提交交易；fixture 销毁页面、网络与本地展示偏好。
 */
test.use({
  viewport: { width: 1920, height: 1170 },
  hlMock: {
    info: {
      perpDexs: [null, { name: "xyz" }, { name: "ez" }],
      allPerpMetas: [
        {
          universe: [{ name: "ETH", szDecimals: 4, maxLeverage: 25, marginTableId: 25 }],
          marginTables: [],
          collateralToken: 0,
        },
        {
          universe: [
            { name: "xyz:TSLA", szDecimals: 3, maxLeverage: 10, marginTableId: 10 },
            { name: "xyz:NVDA", szDecimals: 3, maxLeverage: 20, marginTableId: 20 },
          ],
          marginTables: [],
          collateralToken: 0,
        },
        {
          universe: [{ name: "ez:ETH", szDecimals: 4, maxLeverage: 20, marginTableId: 20 }],
          marginTables: [],
          collateralToken: 1,
        },
      ],
      spotMetaAndAssetCtxs: [
        {
          universe: [],
          tokens: [
            {
              name: "USDC",
              index: 0,
              szDecimals: 8,
              weiDecimals: 8,
              tokenId: "0x1",
              isCanonical: true,
              evmContract: null,
              fullName: null,
            },
            {
              name: "EZSUSD",
              index: 1,
              szDecimals: 8,
              weiDecimals: 8,
              tokenId: "0x2",
              isCanonical: true,
              evmContract: null,
              fullName: null,
            },
          ],
        },
        [],
      ],
    },
  },
});

// 本 spec 只验 HIP-3 行情装配；首访阻断弹窗（SIGLA-1233）预先确认掉。
test.beforeEach(async ({ page }) => {
  await acknowledgeHip3Disclaimer(page);
});

test("HIP-3 头部和提示按真实抵押币装配，关闭跨刷新并按市场隔离", async ({ page }) => {
  // 四次整页导航（含一次 reload），vite dev 单次整页加载可达 10～25s+，默认 30s 不够。
  test.setTimeout(150_000);
  await page.goto("/en-US/trade/xyz:TSLA");
  const name = page.getByTestId("market-display-name");
  const dex = page.getByTestId("market-dex-badge");
  const leverage = page.getByTestId("market-max-leverage");
  const banner = page.getByTestId("hip3-market-banner");
  await expect(name).toHaveText("TSLA-USDC");
  await expect(dex).toHaveText("xyz");
  await expect(leverage).toHaveText("10x");
  await expect(banner).toHaveText(
    "TSLA-USDC is a perp market deployed independently by xyz. See xyz's Docs for more details. Beware of low liquidity, high volatility, and increased liquidation risk.",
  );
  await expect(banner.getByRole("link")).toHaveAttribute(
    "href",
    "https://docs.trade.xyz/consolidated-resources/specification-index",
  );
  await expect(banner.getByRole("link")).toHaveAttribute("target", "_blank");
  await banner.locator('[data-slot="alert-dismiss"]').click();
  await expect(banner).toHaveCount(0);
  await page.reload();
  await expect(name).toHaveText("TSLA-USDC");
  await expect(page.getByTestId("create-order-panel")).toBeVisible();
  await expect(banner).toHaveCount(0);

  await page.goto("/en-US/trade/xyz:NVDA");
  await expect(name).toHaveText("NVDA-USDC");
  await expect(banner).toContainText("NVDA-USDC is a perp market deployed independently by xyz.");

  await page.goto("/en-US/trade/ez:ETH");
  await expect(name).toHaveText("ETH-EZSUSD");
  await expect(dex).toHaveText("ez");
  await expect(banner).toContainText("ETH-EZSUSD is a perp market deployed independently by ez.");
  await expect(banner.getByRole("link")).toHaveAttribute(
    "href",
    "https://www.google.com/search?q=ez",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(name).toBeVisible();
  await expect(dex).toBeVisible();
  await expect(leverage).toHaveText("20x");
  await expect(banner).toBeVisible();

  await page.goto("/en-US/trade/ETH");
  await expect(name).toHaveText("ETH-USDC");
  await expect(leverage).toHaveText("25x");
  await expect(dex).toHaveCount(0);
  await expect(banner).toHaveCount(0);
});
