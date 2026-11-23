import { expect, test } from "../fixtures/test";

/**
 * 场景：Portfolio Fees 卡 Link staking（SIGLA-1014，ADR-0164）——两步链接的第一步（trading 方发起）装配旅程，
 * 以及已链接态的只读展示。
 * 前置：确定性 TradingReady 基线；`userFees.stakingLink` 由网络边界 mock（先 null，`/exchange` 受理后变
 * `requested`）。
 * 动作：打开弹窗 → 输入自身 / 非法地址看挡回 → 输入合法 staking 地址 → 未勾选时签名按钮禁用 → 勾选 → 提交。
 * 断言：/exchange 收到 `linkStakingUser { user: <staking 小写>, isFinalize: false }`（master 直签、无 builder）；
 *       写后回读把状态推进为「待 staking 方确认」。已链接夹具下只读两侧地址、无表单。
 * 安全/清理：/exchange 全由密闭网 mock 接管，不产生真实链接（真链接永久不可逆，实签 QA 只用一次性 testnet 地址）。
 */
const STAKING = "0x91697f31f6d6eFefF708eE44ff90673F9Ad93788";
// 确定性层身份（E2E_DEV_PK，Hardhat #1）的 EIP-55 地址；自身框按 SIGLA-1375 显示缩写。
const SELF = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

let stakingLink: unknown = null;
const exchangeActions: Record<string, unknown>[] = [];

test.use({
  hlMock: {
    info: {
      userAbstraction: "unifiedAccount",
      userFees: () => ({ stakingLink }),
    },
    exchange: async (action) => {
      exchangeActions.push(action as Record<string, unknown>);
      stakingLink = { type: "requested" };
      // 跨过 SharedInfoTransport 对同一 /info payload 的 1s 去重窗口，测的才是真回读。
      await new Promise((resolve) => setTimeout(resolve, 1200));
      return { status: "ok", response: { type: "default" } };
    },
  },
});

test.beforeEach(() => {
  stakingLink = null;
  exchangeActions.length = 0;
});

test("Link Staking step 1：挡回自身 / 非法地址，二次确认后发 linkStakingUser 并回读到待确认", async ({
  page,
}) => {
  await page.goto("/en-US/portfolio");
  await page.getByTestId("portfolio-link-staking").click();
  const dialog = page.getByTestId("link-staking-dialog");
  await expect(dialog.getByTestId("link-staking-status")).toHaveText("Not linked");
  await expect(dialog.getByTestId("link-staking-warning")).toHaveText(
    "This link is permanent. The staking account will have control over assets in the trading account. Do not link to a staking account you do not trust or control.",
  );

  await expect(dialog.getByTestId("link-staking-self")).toHaveValue("0x7099…79C8");
  const peer = dialog.getByTestId("link-staking-peer");
  const submit = dialog.getByTestId("link-staking-submit");
  const acknowledge = dialog.getByTestId("link-staking-acknowledge");

  await peer.fill(SELF.toLowerCase());
  await expect(dialog.getByText("You cannot link an account to itself")).toBeVisible();
  await peer.fill("0x1234");
  await expect(dialog.getByText("Enter a valid address")).toBeVisible();

  await peer.fill(STAKING);
  await expect(submit).toBeDisabled();
  await acknowledge.click();
  await expect(submit).toBeEnabled();

  const exchangeRequest = page.waitForRequest((request) => /\/exchange$/.test(request.url()));
  await submit.click();
  const body = (await exchangeRequest).postDataJSON() as { action: Record<string, unknown> };
  expect(body.action).toMatchObject({
    type: "linkStakingUser",
    user: STAKING.toLowerCase(),
    isFinalize: false,
  });
  expect(body.action).not.toHaveProperty("builder");

  await expect(dialog.getByTestId("link-staking-status")).toHaveText(
    "Awaiting staking account confirmation",
  );
  expect(exchangeActions).toHaveLength(1);
});

test("已链接：只读显示两侧地址，不出表单与签名按钮", async ({ page }) => {
  stakingLink = { type: "tradingUser", stakingUser: STAKING };
  await page.goto("/en-US/portfolio");
  await page.getByTestId("portfolio-link-staking").click();
  const dialog = page.getByTestId("link-staking-dialog");
  await expect(dialog.getByTestId("link-staking-status")).toHaveText("Linked");
  await expect(dialog.getByTestId("link-staking-linked")).toContainText(STAKING);
  await expect(dialog.getByTestId("link-staking-peer")).toHaveCount(0);
  await expect(dialog.getByTestId("link-staking-submit")).toHaveCount(0);
});
