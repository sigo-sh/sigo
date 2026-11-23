import { expect, test } from "../fixtures/test";

// 2026-10-04 mainnet 录制裁剪（SIGLA-970 spike）：venue=out 的 FOMC 利率决议 question 289 +
// 无 venue 的 plain standalone（录制里的 June Fed）。官方弹窗行为见
// `.scratch/outcomes-hl-parity/FINDINGS.md` §2。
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

const VENUE_DECREASE_YES_SLUG =
  "out:federal-reserves-open-market-committee-october-2026-rate-decision-decrease-yes";
const VENUE_NO_CHANGE_YES_SLUG =
  "out:federal-reserves-open-market-committee-october-2026-rate-decision-no-change-yes";
const NO_VENUE_SLUG = "june-fed-rate-change-change";
const STORAGE_KEY = "sigla.outcome.hip4-disclaimer-acknowledged.v1";

test.use({
  hlMock: {
    info: {
      outcomeMeta: {
        outcomes: [
          OUT_VENUE_OUTCOME(3599, "template fallback"),
          OUT_VENUE_OUTCOME(3600, "template:policyRateNoChange"),
          OUT_VENUE_OUTCOME(3601, "template:policyRateDecrease"),
          OUT_VENUE_OUTCOME(3602, "template:policyRateIncrease"),
          {
            outcome: 10225,
            name: "June Fed rate change",
            description: "",
            sideSpecs: [{ name: "Change" }, { name: "No Change" }],
            quoteToken: "USDC",
          },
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
      allMids: { "#36000": "0.9", "#36010": "0.04", "#102250": "0.25" },
    },
  },
});

const DISCLAIMER = { name: "HIP-4 Deployer Disclaimer" } as const;

/**
 * 场景：首次进入第三方 venue 的 outcome 交易页。
 * 前置：干净浏览器上下文（无确认记录），venue=out 的 FOMC question。
 * 动作：打开 Decrease Yes 深链 → 勾选 → Confirm → 整页打开同 venue 的另一 outcome。
 * 断言：弹窗出现且勾选前 Confirm disabled；Esc 关不掉；确认后关闭并落本地键；
 *   reload 进另一 outcome 不再弹（记忆全局一次，FINDINGS §2）。
 * 安全/清理：只读确定性网络 mock，无真实写入；浏览器 context 随测试销毁。
 */
test("venue 市场首次进入弹免责，勾选后才能确认，确认后不再弹", async ({ page }) => {
  await page.goto(`/en-US/trade/${VENUE_DECREASE_YES_SLUG}`);

  const dialog = page.getByRole("dialog", DISCLAIMER);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("deployed independently and permissionlessly");
  const confirm = dialog.getByRole("button", { name: "Confirm" });
  await expect(confirm).toBeDisabled();

  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();

  await dialog.getByRole("checkbox").click();
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBe("true");

  await page.goto(`/en-US/trade/${VENUE_NO_CHANGE_YES_SLUG}`);
  await expect(page.getByTestId("market-header")).toHaveAttribute("data-outcome-coin", "#36000");
  await expect(page.getByRole("dialog", DISCLAIMER)).toHaveCount(0);
});

/**
 * 场景：未确认时不想继续。
 * 前置：同上夹具，无确认记录。
 * 动作：在弹窗里点「Back to Outcomes」。
 * 断言：回到 Outcomes 列表；不写确认键。
 * 安全/清理：只读确定性网络 mock，无真实写入。
 */
test("未确认可返回 Outcomes 列表，不写确认记录", async ({ page }) => {
  await page.goto(`/en-US/trade/${VENUE_DECREASE_YES_SLUG}`);

  const dialog = page.getByRole("dialog", DISCLAIMER);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Back to Outcomes" }).click();

  await expect(page).toHaveURL(/\/en-US\/markets\?tab=outcome$/);
  await expect(page.getByRole("dialog", DISCLAIMER)).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBeNull();
});

/**
 * 场景：协议自发、无 venue 的市场（FINDINGS §2：官方不弹）。
 * 前置：同上夹具，无确认记录。
 * 动作：打开无 venue standalone 的 side 0 深链。
 * 断言：交易页落地，免责弹窗不出现。
 * 安全/清理：只读确定性网络 mock，无真实写入。
 */
test("无 venue 的市场不弹免责", async ({ page }) => {
  await page.goto(`/en-US/trade/${NO_VENUE_SLUG}`);

  await expect(page.getByTestId("market-header")).toHaveAttribute("data-outcome-coin", "#102250");
  await expect(page.getByRole("dialog", DISCLAIMER)).toHaveCount(0);
});
