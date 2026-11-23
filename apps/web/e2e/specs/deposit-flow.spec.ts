import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures/test";

/**
 * 场景：Arbitrum USDC 入金（CCTP 默认 route）走到提交与「已到账」（ADR-0155 / ADR-0158 / ADR-0160）。
 * 前置：确定性身份是 custody local（静默签名器 ⇒ 收款地址 + 自动桥分支，origin=receive-address）；
 *       钱包 Arbitrum Sepolia USDC 余额 100、ETH 足额；Circle 报价 mock。
 * 动作：打开 Deposit 弹窗，自动桥用本地私钥签 EIP-3009 并发 batchDepositForBurnWithAuth。
 * 断言：来源链收到恰好一笔 eth_sendRawTransaction；hlMock 的账本（info 补查）里 CoreDepositWallet→本账户
 *       的 USDC `send`（扣 Circle fee 后）被匹配，弹窗进入 credited，到账额取账本值。
 * 红绿：来源链拒收 tx 时不得进入 crediting。
 * 安全/清理：Arbitrum RPC、Circle、HL 全 mock，不出网、无真实资金；Flow 存 localStorage，随上下文丢弃。
 */
const WALLET = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const CORE_DEPOSIT_WALLET = "0x0B80659a4076E9E93C7DbE0f10675A16a3e5C206";
const TX_HASH = `0x${"ab".repeat(32)}`;
const ARBITRUM_SEPOLIA_RPC = /sepolia-rollup\.arbitrum\.io\/rpc/;
const USDC_100 = `0x${100_000_000n.toString(16).padStart(64, "0")}`;

interface ChainProbe {
  readonly rawTransactions: string[];
  rejected: number;
}

/** 压过夹具里的 Arbitrum 只读 mock：补齐余额、发交易所需的 RPC 与 receipt。 */
async function installDepositChain(
  page: Page,
  options: { readonly rejectSend: boolean },
): Promise<ChainProbe> {
  const probe: ChainProbe = { rawTransactions: [], rejected: 0 };
  await page.route(/iris-api(-sandbox)?\.circle\.com/, (route) =>
    route.fulfill({
      json: [{ finalityThreshold: 1000, minimumFee: 0, forwardFee: { high: 200000 } }],
    }),
  );
  await page.route(ARBITRUM_SEPOLIA_RPC, async (route) => {
    const body = route.request().postDataJSON() as { id?: unknown; method?: string };
    const answer = (request: { id?: unknown; method?: string; params?: unknown[] }) => {
      const id = request.id ?? null;
      const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });
      switch (request.method) {
        case "eth_chainId":
          return ok("0x66eee");
        case "eth_call":
          return ok(USDC_100);
        case "eth_getCode":
          return ok("0x");
        case "eth_getBalance":
          return ok("0xde0b6b3a7640000");
        case "eth_blockNumber":
          return ok("0x10");
        case "eth_getBlockByNumber":
          return ok({
            number: "0x10",
            hash: `0x${"11".repeat(32)}`,
            parentHash: `0x${"00".repeat(32)}`,
            timestamp: "0x65000000",
            baseFeePerGas: "0x5f5e100",
            gasLimit: "0x1c9c380",
            gasUsed: "0x0",
            transactions: [],
          });
        case "eth_gasPrice":
          return ok("0x5f5e100");
        case "eth_maxPriorityFeePerGas":
          return ok("0x0");
        case "eth_getTransactionCount":
          return ok("0x0");
        case "eth_estimateGas":
          return ok("0x493e0");
        case "eth_sendRawTransaction":
          if (options.rejectSend) {
            probe.rejected += 1;
            return {
              jsonrpc: "2.0",
              id,
              error: { code: -32000, message: "insufficient funds for gas * price + value" },
            };
          }
          probe.rawTransactions.push(String((request.params ?? [])[0]));
          return ok(TX_HASH);
        case "eth_getTransactionReceipt":
          return ok({
            transactionHash: TX_HASH,
            transactionIndex: "0x0",
            blockHash: `0x${"11".repeat(32)}`,
            blockNumber: "0x10",
            from: WALLET,
            to: CORE_DEPOSIT_WALLET,
            cumulativeGasUsed: "0x493e0",
            gasUsed: "0x493e0",
            effectiveGasPrice: "0x5f5e100",
            status: "0x1",
            type: "0x2",
            logs: [],
            logsBloom: `0x${"00".repeat(256)}`,
          });
        default:
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32601, message: `e2e 未认领 ${request.method}` },
          };
      }
    };
    const payload = Array.isArray(body) ? body.map(answer) : answer(body);
    await route.fulfill({ json: payload as object });
  });
  return probe;
}

// 账本条目：CCTP forward 在 HL 账本里是 CoreDepositWallet → 本账户的 USDC `send`，金额为扣 Circle fee 后。
// 时间取模块加载时刻（早于提交，落在匹配器的 60s 时钟容差内）。到账由 crediting 期间的 info 补查读到
// （补查才是到账判据，WS 只是加速，useFundsLedgerWatch）；crediting 之前不会被匹配。
const LEDGER_ENTRY = {
  time: Date.now(),
  hash: `0x${"cd".repeat(32)}`,
  delta: {
    type: "send",
    user: CORE_DEPOSIT_WALLET,
    destination: WALLET,
    sourceDex: "spot",
    destinationDex: "spot",
    token: "USDC",
    amount: "99.8",
    usdcValue: "99.8",
    fee: "0.0",
    nativeTokenFee: "0.0",
    nonce: Date.now(),
    feeToken: "USDC",
  },
};

test.use({
  hlMock: {
    info: { userNonFundingLedgerUpdates: [LEDGER_ENTRY] },
    ws: {
      userNonFundingLedgerUpdates: {
        channel: "userNonFundingLedgerUpdates",
        data: { isSnapshot: true, user: WALLET, nonFundingLedgerUpdates: [] },
      },
    },
  },
});

test(
  "Arbitrum USDC 入金：自动桥上链 → crediting → 账本到账 → credited",
  { tag: "@smoke" },
  async ({ page }) => {
    const probe = await installDepositChain(page, { rejectSend: false });
    await page.goto("/en-US/trade/ETH");

    await page.getByTestId("trade-account-deposit").click();
    const dialog = page.getByRole("dialog").last();

    // 账本条目在手：crediting 一出现补查即命中，中间态瞬时，不断言；终态 credited 才稳定。
    const credited = dialog.getByTestId("deposit-flow-credited");
    await expect(credited).toBeVisible({ timeout: 20_000 });
    await expect(credited).toContainText("99.8");
    expect(probe.rawTransactions).toHaveLength(1);
  },
);

test(
  "Arbitrum USDC 入金：来源链拒收交易时不进入 crediting",
  { tag: "@smoke" },
  async ({ page }) => {
    const probe = await installDepositChain(page, { rejectSend: true });
    await page.goto("/en-US/trade/ETH");

    await page.getByTestId("trade-account-deposit").click();
    const dialog = page.getByRole("dialog").last();
    await expect(dialog.getByTestId("deposit-embedded")).toBeVisible();

    // 自动桥已尝试发送并被拒：不留 Flow（失败不留 Flow，useDeposit 契约）。
    // 先等 UI 终态（桥 mutation error ⇒ 错误提示出现、进行态文案收起），再断言没进 crediting——
    // 只等 probe 计数会在 UI 还没反应前就断言 count 0，回归成「拒收后仍进 crediting」也会假绿。
    await expect.poll(() => probe.rejected).toBeGreaterThan(0);
    await expect(dialog.getByTestId("funding-wallet-error")).toBeVisible();
    await expect(dialog.getByTestId("deposit-embedded-status")).toHaveCount(0);
    await expect(dialog.getByTestId("deposit-flow-crediting")).toHaveCount(0);
    expect(probe.rawTransactions).toHaveLength(0);
  },
);
