import { expect, test } from "../fixtures/test";
import { load } from "../mocks/recordings";

// 保留录制的 spot universe，浏览概率显式注入各侧 mark；mid 不再充当展示夹具。
const spotSnapshot = load<readonly [unknown, ReadonlyArray<{ readonly coin: string }>]>(
  "info-spotMetaAndAssetCtxs.json",
);
if (spotSnapshot === undefined) throw new Error("FIXTURE_GAP: 缺少 spot asset contexts");

test.use({
  hlMock: {
    info: {
      spotMetaAndAssetCtxs: [
        spotSnapshot[0],
        [
          ...spotSnapshot[1].filter((ctx) => !["#102180", "#102181"].includes(ctx.coin)),
          { coin: "#102180", markPx: "0.872135", dayNtlVlm: "0", circulatingSupply: "0" },
          { coin: "#102181", markPx: "0.127865", dayNtlVlm: "0", circulatingSupply: "0" },
        ],
      ],
      allMids: {
        "#102180": "0.872135",
        "#102181": "0.127865",
      },
    },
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
            totalSupply: "1000",
          },
        },
      },
    },
  },
});

/**
 * 场景：从 Outcomes 搜索结果进入指定 outcome 交易面。
 * 前置：fixture 提供 May CPI 的 Yes/No mark 与 mid。
 * 动作：搜索 May CPI 并点击卡片标题。
 * 断言：标题进入首展示档的 URL，header 接 live 当前侧（非 allMids），切 No 后旧 Yes 帧不串台。
 * 安全/清理：只读场景使用密闭网 mock，无真实写入，无需清理。
 */
test("Outcomes 搜索并点击标题 → 当前侧实时 header 与 No 路由", async ({ page, hlMockHandle }) => {
  await page.goto("/en-US/markets?tab=outcome");

  await expect(page.getByRole("heading", { name: "Markets" })).toBeVisible();
  // 零成交市场默认隐藏（SIGLA-2169）：May CPI fixture 两侧 24h 成交量都是 0，先打开开关再搜索。
  await page.getByTestId("markets-outcome-show-empty").click();
  await page.getByPlaceholder("Search").fill("May CPI");

  const card = page.locator("article").filter({ hasText: "May CPI year-over-year" });
  await expect(card).toBeVisible();
  await card.getByRole("link", { name: "May CPI year-over-year" }).click();

  await expect(page).toHaveURL(/\/en-US\/trade\/may-cpi-year-over-year-below-43-yes$/);
  await expect(page.getByTestId("market-header")).toContainText("Below 4.3%");
  await expect(page.getByTestId("outcome-chance")).toContainText("87%");
  await expect(page.getByTestId("market-header")).toContainText("0.80000");
  await expect(page.getByTestId("outcome-price-value")).toHaveText("0.80000");
  await expect(page.getByTestId("outcome-volume-value")).toHaveText("61.06 USDC");
  await expect(page.getByTestId("outcome-open-interest-value")).toHaveText("$462");
  await expect(page.getByTestId("outcome-ends-in")).toHaveCount(0);
  await expect(page.getByTestId("outcome-settles-at")).toHaveCount(0);
  await page.goto("/en-US/trade/may-cpi-year-over-year-below-43-no");
  await expect(page.getByTestId("market-header")).toHaveAttribute("data-outcome-coin", "#102181");
  // 总 channel refcount 含已关闭 socket；以当前 No 实际收到帧后的非空值确认就绪。
  await expect
    .poll(async () => {
      hlMockHandle.emitWs("activeAssetCtx", {
        channel: "activeSpotAssetCtx",
        data: {
          coin: "#102181",
          ctx: {
            markPx: "0.3",
            midPx: "0.31",
            prevDayPx: "0.27",
            dayNtlVlm: "45.12",
            dayBaseVlm: "164",
            circulatingSupply: "462",
          },
        },
      });
      return page.getByTestId("outcome-chance-value").textContent();
    })
    .toBe("30%");
  await expect(page.getByTestId("outcome-price-value")).toHaveText("0.31000");
  await expect(page.getByTestId("outcome-change-value")).toHaveText("+0.03000 / +11.11%");
  hlMockHandle.emitWs("activeAssetCtx", {
    channel: "activeSpotAssetCtx",
    data: {
      coin: "#102180",
      ctx: {
        markPx: "0.9",
        midPx: "0.91",
        prevDayPx: "0.73",
        dayNtlVlm: "118.88",
        dayBaseVlm: "164",
        circulatingSupply: "462",
      },
    },
  });
  await expect(page.getByTestId("outcome-chance-value")).toHaveText("30%");
  await expect(page.getByTestId("outcome-volume-value")).toHaveText("45.12 USDC");
});
