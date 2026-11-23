import { expect, test } from "../fixtures/test";

/**
 * 场景：/staking 整页装配（三卡 + 验证人表 + 统计窗口）与两条 master 直签写路径（cDeposit / tokenDelegate）。
 * 前置：确定性 TradingReady 基线；validatorSummaries 与四个用户态口全部由网络边界 mock。
 * 动作：读面校验取整方向与「N/A = 样本不齐位」并经 View All 进入独立只读全页；再跑 Transfer 与 Stake。
 * 断言：Total Staked/Your Stake 用 floor 而表内 Your Stake 用 round；不齐位行显 N/A；
 *       /exchange 收到 wei = HYPE×1e8 的 cDeposit 与 tokenDelegate；成功后权威读被重新拉取。
 * 安全/清理：/exchange 全由密闭网 mock 接管，不产生真实质押或资金变化，无需清理。
 */
const VALIDATOR_A = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const VALIDATOR_B = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

let undelegated = "3.5";
let delegated = "12.9";
let summaryReadCount = 0;
const exchangeActions: { type?: string; wei?: number; isUndelegate?: boolean }[] = [];

function validator(over: Record<string, unknown> = {}) {
  return {
    validator: VALIDATOR_A,
    signer: VALIDATOR_A,
    name: "Alpha",
    description: "Alpha validator",
    nRecentBlocks: 10,
    stake: 123_490_000_000, // 1234.9 HYPE
    isJailed: false,
    unjailableAfter: 0,
    isActive: true,
    commission: "0.01",
    stats: [
      ["day", { uptimeFraction: "1.0", predictedApr: "0.05", nSamples: 1000 }],
      ["week", { uptimeFraction: "0.99", predictedApr: "0.0371", nSamples: 7000 }],
      ["month", { uptimeFraction: "0.98", predictedApr: "0.03", nSamples: 30000 }],
    ],
    ...over,
  };
}

test.use({
  hlMock: {
    info: {
      validatorSummaries: () => [
        validator(),
        // 同侪：week 档样本数远低于峰值 → Uptime / Est. APR 必须显 N/A（不是 0）。
        validator({
          validator: VALIDATOR_B,
          name: "Bravo",
          description: "Bravo validator",
          stake: 1_000_000_000, // 10 HYPE
          stats: [
            ["day", { uptimeFraction: "1.0", predictedApr: "0.05", nSamples: 1000 }],
            ["week", { uptimeFraction: "1.0", predictedApr: "0.09", nSamples: 10 }],
            ["month", { uptimeFraction: "1.0", predictedApr: "0.09", nSamples: 30000 }],
          ],
        }),
      ],
      delegatorSummary: () => {
        summaryReadCount += 1;
        return {
          delegated,
          undelegated,
          totalPendingWithdrawal: "0.0",
          nPendingWithdrawals: 0,
        };
      },
      delegations: () => [{ validator: VALIDATOR_A, amount: delegated, lockedUntilTimestamp: 1 }],
      delegatorRewards: () => [],
      delegatorHistory: () => [],
      spotClearinghouseState: () => ({
        balances: [
          { coin: "USDC", token: 0, total: "0", hold: "0", entryNtl: "0" },
          { coin: "HYPE", token: 1105, total: "2.667396", hold: "0", entryNtl: "0" },
        ],
      }),
    },
    exchange: async (action) => {
      exchangeActions.push(action as { type?: string; wei?: number; isUndelegate?: boolean });
      if (action.type === "cDeposit") undelegated = "5.0";
      if (action.type === "tokenDelegate") delegated = "14.4";
      // 真实 ack 有网络往返；这里显式给一段 > 1s 的 pending 窗口，同时跨过 shared-kernel
      // SharedInfoTransport 对同一 /info payload 的 1s 去重窗口（DEDUP_GRACE_MS）——
      // 否则「写后回读」会命中那份缓存，测出来的就不是回写本身。
      await new Promise((resolve) => setTimeout(resolve, 1200));
      return { status: "ok", response: { type: "default" } };
    },
  },
});

test.beforeEach(() => {
  undelegated = "3.5";
  delegated = "12.9";
  summaryReadCount = 0;
  exchangeActions.length = 0;
});

test("/staking 读面：取整方向逐项不同，N/A 只落在样本不齐位的行", async ({ page }) => {
  await page.goto("/en-US/staking");

  // 全网 Total Staked = (1234.9 + 10) floor → 1,244；Your Stake = 12.9 floor → 12。
  await expect(page.getByText("1,244")).toBeVisible();
  await expect(page.getByText("12", { exact: true })).toBeVisible();

  // 同一个 12.9，验证人表 Your Stake 列用 round → 13。
  const alpha = page.getByRole("row").filter({ hasText: "Alpha" });
  await expect(alpha.getByText("13", { exact: true })).toBeVisible();
  await expect(alpha.getByText("3.71%")).toBeVisible();

  // Bravo 的 week 档样本不齐位 → 两列都 N/A。
  const bravo = page.getByRole("row").filter({ hasText: "Bravo" });
  await expect(bravo.getByText("N/A")).toHaveCount(2);

  // 默认 7D；切到 24h 后两个 validator 齐位 → 都出 5.00%。
  const window = page.getByLabel("Statistics window");
  await expect(window).toHaveValue("week");
  await window.selectOption("day");
  await expect(page.getByText("5.00%")).toHaveCount(2);

  // 独立全页走真实路由/懒加载装配，保留自己的默认窗口与只读行。
  await page.getByRole("link", { name: "View All", exact: true }).click();
  await expect(page).toHaveURL(/\/en-US\/staking\/validatorPerformance$/);
  await expect(page.getByRole("heading", { name: "Validator Performance" })).toBeVisible();
  await expect(page.getByRole("columnheader")).toHaveCount(8);
  await expect(page.getByLabel("Statistics window")).toHaveValue("week");
  await expect(page.getByLabel("Rows per page")).toHaveValue("25");
  await expect(page.getByLabel("Rows per page").getByRole("option")).toHaveText([
    "5",
    "10",
    "25",
    "50",
  ]);
  const fullPageAlpha = page.getByRole("row").filter({ hasText: "Alpha" });
  await expect(fullPageAlpha).toBeVisible();
  await fullPageAlpha.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("/staking 写面：Transfer 与 Stake 都发 master 直签 action，wei = HYPE×1e8", async ({
  page,
}) => {
  await page.goto("/en-US/staking");
  await expect(page.getByTestId("staking-open-stake")).toBeEnabled();

  // ── cDeposit：MAX 取 spot HYPE 可动用额 2.667396 ──
  await page.getByTestId("staking-open-transfer").click();
  await expect(page.getByTestId("staking-transfer-dialog")).toBeVisible();
  await page.getByRole("button", { name: "MAX" }).click();
  await expect(page.getByPlaceholder("Amount")).toHaveValue("2.66739600");

  const depositRequest = page.waitForRequest((request) => {
    if (!/\/exchange$/.test(request.url())) return false;
    const body = request.postDataJSON() as { action?: { type?: string } };
    return body.action?.type === "cDeposit";
  });
  const beforeTransferReads = summaryReadCount;
  await page.getByTestId("staking-transfer-submit").click();
  const depositBody = (await depositRequest).postDataJSON() as {
    action: { type: string; wei: number };
  };
  expect(depositBody.action).toMatchObject({ type: "cDeposit", wei: 266_739_600 });

  // 写落地后权威读被重新拉取，Available to Stake 回写。
  await expect(page.getByText("5.00000000 HYPE")).toBeVisible();
  expect(summaryReadCount).toBeGreaterThan(beforeTransferReads);

  // ── tokenDelegate：选 validator → 输入 → 提交 ──
  await page.getByTestId("staking-open-stake").click();
  await expect(page.getByTestId("staking-stake-dialog")).toBeVisible();
  await page.getByTestId("staking-validator-select").click();
  await page.getByRole("option", { name: /Alpha/ }).click();
  await page.getByPlaceholder("Amount").fill("1.5");

  const delegateRequest = page.waitForRequest((request) => {
    if (!/\/exchange$/.test(request.url())) return false;
    const body = request.postDataJSON() as { action?: { type?: string } };
    return body.action?.type === "tokenDelegate";
  });
  await page.getByTestId("staking-delegate-submit").click();
  const delegateBody = (await delegateRequest).postDataJSON() as {
    action: { type: string; validator: string; wei: number; isUndelegate: boolean };
  };
  expect(delegateBody.action).toMatchObject({
    type: "tokenDelegate",
    validator: VALIDATOR_A,
    wei: 150_000_000,
    isUndelegate: false,
  });

  // 两条写路径都不经 agent —— 请求里没有 builder 注入。
  expect(exchangeActions.map((action) => action.type)).toEqual(["cDeposit", "tokenDelegate"]);
});
