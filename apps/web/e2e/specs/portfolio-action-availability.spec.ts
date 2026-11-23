import { expect, test } from "../fixtures/test";
import { scenarios } from "../mocks/recordings";

const account = scenarios.accountWithPositions();

test.use({
  hlMock: {
    info: {
      userAbstraction: "unifiedAccount",
      clearinghouseState: account.info,
    },
    ...(account.ws ? { ws: { clearinghouseState: account.ws } } : {}),
  },
});

const HEADER_ACTION_ROW = ["Stake", "Swap", "EVM · Core", "Account type", "Withdraw", "Deposit"];

/**
 * 场景：Portfolio 顶栏按稿 web-portfolio 的顺序与文案排布；Stake / Swap / Account type /
 * EVM · Core 与余额行 Send 打开真模态框（顶栏不再有 Send，随稿收进余额行）。
 * 前置：Unified 账户 + 一条真实录制持仓 + Spot 余额的确定性夹具。
 * 动作：读顶栏按钮排；依次打开 Stake / Swap / Account type / EVM · Core；
 * 再从 HYPE 余额行打开 Send Tokens。
 * 断言：按钮排等于稿；Fees 卡 Link staking 打开弹窗且显示 Not linked（写路径另见 portfolio-link-staking）；Swap 弹窗 Pay token=USDC、Receive token 排除 Pay token；
 * EVM Transfer 预选 USDC；
 * 余额行 Send 预选 HYPE；无导航、无 `/exchange`。
 * 安全/清理：全程密闭网 mock，只开弹窗不提交，无真实资金写入或金融状态清理。
 */
test("Portfolio 顶栏按 HL 排布，账户动作与 Swap 打开真模态框", async ({ page }) => {
  // EVM Transfer 弹窗打开即读 HyperEVM 余额 / gas（eth_call / eth_getBalance）：确定性层禁出网，
  // 每条 JSON-RPC（含 batch）都回零值，只验弹窗装配，不验链上数值。
  await page.route(/rpc\.hyperliquid-testnet\.xyz\/evm/, (route) => {
    const zero = (id: unknown) => ({ jsonrpc: "2.0", id, result: `0x${"0".repeat(64)}` });
    const body: unknown = route.request().postDataJSON();
    return route.fulfill({
      json: Array.isArray(body)
        ? body.map((call: { readonly id?: unknown }) => zero(call.id))
        : zero((body as { readonly id?: unknown } | null)?.id ?? 1),
    });
  });
  await page.goto("/en-US/portfolio");
  await expect(page.getByRole("heading", { name: "Portfolio" })).toBeVisible();
  const initialUrl = page.url();
  const requestedUrls: string[] = [];
  page.on("request", (request) => requestedUrls.push(request.url()));

  const actionRow = page.getByTestId("portfolio-header-actions").getByRole("button");
  // Unified 账户同 HL 不出 Perps · Spot：按钮排恰为恒显六颗。
  await expect(actionRow).toHaveText(HEADER_ACTION_ROW);
  await expect(actionRow.filter({ hasText: "Send" })).toHaveCount(0);

  // 顶栏 Stake 开 PortfolioStakeDialog（SIGLA-1783），Escape 可关。
  await page.getByRole("button", { name: "Stake", exact: true }).click();
  const stakeDialog = page.getByTestId("portfolio-stake-dialog");
  await expect(stakeDialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(stakeDialog).toHaveCount(0);

  // Link staking 入口在 Fees 卡（View fee schedule 旁，SIGLA-1796），不在顶栏。
  await page.getByTestId("portfolio-link-staking").click();
  const linkDialog = page.getByTestId("link-staking-dialog");
  await expect(linkDialog).toBeVisible();
  await expect(linkDialog.getByTestId("link-staking-status")).toHaveText("Not linked");
  await page.keyboard.press("Escape");
  await expect(linkDialog).toHaveCount(0);

  // Swap Stablecoins（SIGLA-1013）：候选 = testnet 白名单 × 录制 spotMeta 的直接盘（@1115 TZERO/USDC、
  // @1200 USDZZ/USDC）；Pay token 默认 USDC，Receive token 列表排除 Pay（SIGLA-1783 金额井版式）。
  await page.getByRole("button", { name: "Swap", exact: true }).click();
  const swapDialog = page.getByTestId("stablecoin-swap-dialog");
  await expect(swapDialog).toBeVisible();
  await expect(swapDialog.getByRole("combobox", { name: "Pay token" })).toContainText("USDC");
  await expect(swapDialog.getByRole("combobox", { name: "Receive token" })).toContainText("USDT");
  await swapDialog.getByRole("combobox", { name: "Receive token" }).click();
  await expect(page.getByRole("option")).toContainText(["USDT", "USDZZ"]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("option")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(swapDialog).toHaveCount(0);

  await page.getByRole("button", { name: "Account type", exact: true }).click();
  await expect(page.getByTestId("account-type-dialog")).toBeVisible();
  await expect(page.getByTestId("account-type-option-unified")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "EVM · Core", exact: true }).click();
  await expect(page.getByTestId("core-evm-transfer-dialog")).toBeVisible();
  await expect(page.getByTestId("core-evm-transfer-coin")).toContainText("USDC");
  // 方向由 From/To 卡间的翻转钮切换（稿版式），EVM → Spot 后 From 变 HyperEVM。
  const evmDialog = page.getByTestId("core-evm-transfer-dialog");
  await expect(evmDialog.getByTestId("core-evm-transfer-route-from")).toContainText("HyperCore");
  await page.getByRole("button", { name: "Switch direction" }).click();
  await expect(evmDialog.getByTestId("core-evm-transfer-route-from")).toContainText("HyperEVM");
  await page.keyboard.press("Escape");

  await page.getByTestId("tab-positions").click();
  await page.getByRole("button", { name: "Set TP/SL", exact: true }).click();
  await expect(page.getByTestId("position-tpsl-dialog")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("tab", { name: /^Balances/ }).click();

  await page.getByTestId("core-token-send-action-1105").click();
  await expect(page.getByTestId("core-token-send-dialog")).toBeVisible();
  await expect(page.getByTestId("core-token-send-coin")).toContainText("HYPE");

  // 动作只开弹窗、不跳页；活动区 tab 会同步到 `?tab=`（预期），故只比 pathname。
  expect(new URL(page.url()).pathname).toBe(new URL(initialUrl).pathname);
  expect(requestedUrls.filter((url) => new URL(url).pathname === "/exchange")).toEqual([]);
});
