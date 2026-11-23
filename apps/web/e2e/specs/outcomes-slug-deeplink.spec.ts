import { expect, test } from "../fixtures/test";

// 2026-10-04 mainnet 录制裁剪（SIGLA-970 spike）：venue=out 的 FOMC 利率决议 question 289，
// 及它用到的 policyRate 模板。官方 slug 原文见 `.scratch/outcomes-hl-parity/FINDINGS.md` §1.3。
const OUT_VENUE_OUTCOME = (outcome: number, name: string) => ({
  outcome,
  name,
  description: outcome === 3599 ? "other" : "",
  sideSpecs: [{ name: "Yes" }, { name: "No" }],
  quoteToken: "USDC",
  venue: "out",
  deployerFeeScale: "1.0",
});

const QUESTION_OUTCOME_TEMPLATE = (id: string, name: string) => ({
  id,
  name,
  description: "",
  keywords: [],
  role: { questionOutcome: { parent: "policyRateDecision" } },
});

const OFFICIAL_DECREASE_NO_SLUG =
  "out:federal-reserves-open-market-committee-october-2026-rate-decision-decrease-no";

test.use({
  hlMock: {
    info: {
      outcomeMeta: {
        outcomes: [
          OUT_VENUE_OUTCOME(3599, "template fallback"),
          OUT_VENUE_OUTCOME(3600, "template:policyRateNoChange"),
          OUT_VENUE_OUTCOME(3601, "template:policyRateDecrease"),
          OUT_VENUE_OUTCOME(3602, "template:policyRateIncrease"),
        ],
        questions: [
          {
            question: 289,
            name: "template:policyRateDecision",
            description:
              "decisionDeadline:20261209-2300|decisionLabel:October 2026|institution:Federal Reserve's Open Market Committee|officialSource:Federal Reserve's Open Market Committee|policyMeasure:The upper bound target range of the federal funds rate|scheduledDecision:20261028-1800",
            fallbackOutcome: 3599,
            namedOutcomes: [3600, 3601, 3602],
            settledNamedOutcomes: [],
          },
        ],
        deployers: [],
      },
      outcomeTemplates: [
        {
          id: "policyRateDecision",
          name: "{institution} {decisionLabel} rate decision",
          description: "",
          keywords: [
            ["decisionDeadline", "dateTime"],
            ["decisionLabel", "string"],
            ["institution", "string"],
            ["officialSource", "string"],
            ["policyMeasure", "string"],
            ["scheduledDecision", "dateTime"],
          ],
          role: "question",
        },
        QUESTION_OUTCOME_TEMPLATE("policyRateNoChange", "No change"),
        QUESTION_OUTCOME_TEMPLATE("policyRateDecrease", "Decrease"),
        QUESTION_OUTCOME_TEMPLATE("policyRateIncrease", "Increase"),
      ],
      allMids: { "#36010": "0.04", "#36011": "0.96" },
    },
  },
});

/**
 * 场景：官方 app.hyperliquid.xyz 的 outcome 深链（带 venue 前缀）直接贴进 Sigla。
 * 前置：mainnet 裁剪夹具，venue=out 的多结果 question，官方 slug 原文取自 spike FINDINGS。
 * 动作：打开多结果 question 中 Decrease 的 side 1（No）官方 slug。
 * 断言：URL 原样保留；交易页落到 side 1 coin `#36011`，不折叠到 side 0。
 * 安全/清理：只读确定性网络 mock，无真实写入，无需清理。
 */
test("官方格式 slug 深链打开对应 side 的交易页", async ({ page }) => {
  await page.goto(`/en-US/trade/${OFFICIAL_DECREASE_NO_SLUG}`);

  await expect(page.getByTestId("market-header")).toHaveAttribute("data-outcome-coin", "#36011");
  await expect(page).toHaveURL(new RegExp(`/en-US/trade/${OFFICIAL_DECREASE_NO_SLUG}$`));
});

/**
 * 场景：深链大小写 / 标点与规范 slug 不同（官方查表前同样归一）。
 * 前置：同上夹具。
 * 动作：打开大写 + 多余标点的 Decrease No 变体。
 * 断言：落到同一 side，URL 被 replace 成规范 slug。
 * 安全/清理：只读确定性网络 mock，无真实写入，无需清理。
 */
test("slug 大小写 / 标点变体落到同一 side 并纠正为规范 URL", async ({ page }) => {
  await page.goto(
    "/en-US/trade/OUT:Federal-Reserve's-Open-Market-Committee-October-2026-Rate-Decision-Decrease-No",
  );

  await expect(page).toHaveURL(new RegExp(`/en-US/trade/${OFFICIAL_DECREASE_NO_SLUG}$`));
  await expect(page.getByTestId("market-header")).toHaveAttribute("data-outcome-coin", "#36011");
});

/**
 * 场景：深链指向已下架市场 / Sigla 旧格式 / question 的 fallback（官方同样打不开）。
 * 前置：同上夹具（三者都不在当前 universe 的可交易 side 里）。
 * 动作：逐个打开。
 * 断言：被 replace 回 Outcomes 列表页，而不是停在空白交易页。
 * 安全/清理：只读确定性网络 mock，无真实写入，无需清理。
 */
for (const [label, slug] of [
  ["已下架的 Recurring", "btc-above-84601-yes-oct-04-0600"],
  ["Sigla 旧格式", "june-fed-rate-change-no-change-10225-side-1"],
  ["question 的 fallback", "out:template-fallback-yes"],
] as const) {
  test(`无法解析的 slug 回到 Outcomes 列表：${label}`, async ({ page }) => {
    await page.goto(`/en-US/trade/${slug}`);

    await expect(page).toHaveURL(/\/en-US\/markets\?tab=outcome$/);
    await expect(page.getByRole("heading", { name: "Markets" })).toBeVisible();
  });
}
