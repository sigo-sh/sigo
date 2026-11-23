import { expect, test } from "../fixtures/test";

test.use({
  hlMock: {
    ws: {
      activeAssetCtx: {
        channel: "activeSpotAssetCtx",
        data: {
          coin: "#102180",
          ctx: {
            markPx: "0.872135",
            midPx: "0.8",
            prevDayPx: "0.9",
            dayNtlVlm: "61.064",
            dayBaseVlm: "164",
            circulatingSupply: "462",
          },
        },
      },
    },
  },
});

const OUTCOME_TITLE = "May CPI year-over-year";
const OUTCOME_STORAGE_KEY = "sigla:favorites:testnet:sigla-outcome-favorites-v1";

/**
 * 场景：MarketSelector Outcome 收藏贯穿鼠标、键盘、Favorites 常驻 tab 与设备本地恢复。
 * 前置：确定性 HL fixture 提供 question:820，浏览器三类收藏均为空。
 * 动作：鼠标收藏后跨 Perp / Spot / Outcome 的收藏条切 $/%、导航与高亮，再查看 tab、刷新与 Ctrl+S。
 * 断言：同一 Outcome identity 在 Favorites 常驻（带计数）、不进 All（spec §1.1）、不在其他 tab 置顶
 *      （spec §5）；仅 Outcome 收藏亦保栏、canonical Yes 价/日变与 header 同源；取消后 Favorites 显示空态。
 * 安全/清理：全程密闭网 mock，只写当前测试 browser context 的 localStorage，末尾取消收藏。
 */
test("Outcome 收藏在星标、快捷键、Favorites tab 与刷新间保持同一 identity", async ({ page }) => {
  // 跨 perp / outcome / spot 多次整页导航 + 刷新，vite dev 下超出默认 30s。
  test.setTimeout(120_000);
  await page.goto("/en-US/trade/BTC");
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  const body = page.getByTestId("symbol-table-body");
  const outcomeRow = body.getByRole("row").filter({ hasText: OUTCOME_TITLE });
  const outcomeStar = outcomeRow.getByTestId(/^symbol-favorite-/);

  await page.getByTestId("market-symbol-trigger").click();
  await expect(page.getByTestId("market-tab-favorites")).toHaveText("★ Favorites (0)");
  await page.getByTestId("market-tab-outcome").click();
  await page.getByTestId("symbol-selector-search").fill(OUTCOME_TITLE);

  await expect(outcomeStar).toHaveAttribute("aria-label", "Add to favorites");
  await outcomeStar.click();
  await expect(outcomeStar).toHaveAttribute("aria-label", "Remove from favorites");
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), OUTCOME_STORAGE_KEY))
    .toContain("question:820");
  await expect
    .poll(() =>
      page.evaluate(() => ({
        perp: localStorage.getItem("sigla:favorites:testnet:sigla-perp-favorites-v3"),
        spot: localStorage.getItem("sigla:favorites:testnet:sigla-spot-favorites-v3"),
      })),
    )
    .toEqual({ perp: null, spot: null });

  // 仅第三 bucket 有收藏时，三个交易 provider 均装配同一栏；导航使用真实 canonical Yes slug。
  await page.keyboard.press("Escape");
  const bar = page.getByTestId("favorite-bar");
  const chip = bar.getByRole("button", { name: new RegExp(OUTCOME_TITLE) });
  await expect(bar).toHaveCount(1);
  await expect(chip).toContainText("-3.10%");
  await page.getByTestId("favorite-mode-price").click();
  await expect(chip).toContainText("0.80000");
  await chip.click();
  await expect(page).toHaveURL(/\/trade\/may-cpi-year-over-year-below-43-yes$/);
  await expect(chip).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("outcome-price-value")).toHaveText("0.80000");
  await page.goto("/en-US/trade/may-cpi-year-over-year-below-43-no");
  await expect(page.getByTestId("market-header")).toHaveAttribute("data-outcome-coin", "#102181");
  await expect(chip).toHaveAttribute("aria-current", "page");
  await expect(chip).toContainText("0.80000");
  await page.goto("/en-US/trade/PURR/USDC");
  await expect(chip).not.toHaveAttribute("aria-current", "page");
  await expect(chip).toContainText("0.80000");
  await chip.click();
  await expect(page).toHaveURL(/\/trade\/may-cpi-year-over-year-below-43-yes$/);
  await page.getByTestId("favorite-mode-change").click();
  await expect(chip).toContainText("-3.10%");
  await expect(page.getByTestId("outcome-change-value")).toContainText("-3.10%");
  await page.goto("/en-US/trade/BTC");
  await expect(chip).not.toHaveAttribute("aria-current", "page");
  await expect(chip).toContainText("-3.10%");
  await page.getByTestId("market-symbol-trigger").click();

  await page.getByTestId("symbol-selector-search").fill("");
  await expect(page.getByTestId("market-tab-favorites")).toHaveText("★ Favorites (1)");
  await page.getByTestId("market-tab-favorites").click();
  await expect(outcomeStar).toBeVisible();

  // 一级 tab 按设备记住：重开、刷新后仍停在 Favorites。
  await page.keyboard.press("Escape");
  await page.getByTestId("market-symbol-trigger").click();
  await expect(page.getByTestId("market-tab-favorites")).toHaveAttribute("data-state", "active");
  await expect(outcomeStar).toBeVisible();

  await page.reload();
  await page.getByTestId("market-symbol-trigger").click();
  await expect(page.getByTestId("market-tab-favorites")).toHaveAttribute("data-state", "active");
  await expect(outcomeStar).toHaveAttribute("aria-label", "Remove from favorites");

  // All 不含 Outcome（spec §1.1）。
  await page.getByTestId("market-tab-all").click();
  await expect(page.getByTestId("symbol-row-BTC")).toBeVisible();
  await expect(outcomeRow).toHaveCount(0);

  await page.getByTestId("market-tab-outcome").click();
  await outcomeStar.click();
  await expect(outcomeStar).toHaveAttribute("aria-label", "Add to favorites");

  // 键盘：只剩一行时 Ctrl+S 作用于它，重复即取消。
  await page.getByTestId("symbol-selector-search").fill(OUTCOME_TITLE);
  await page.keyboard.press("Control+s");
  await expect(outcomeStar).toHaveAttribute("aria-label", "Remove from favorites");
  await page.keyboard.press("Control+s");
  await expect(outcomeStar).toHaveAttribute("aria-label", "Add to favorites");

  await page.getByTestId("symbol-selector-search").fill("");
  await page.getByTestId("market-tab-favorites").click();
  await expect(page.getByTestId("market-favorites-empty")).toBeVisible();
});
