import { expect, test } from "../fixtures/test";

/**
 * 场景：Spot / Perps 共用 Trade Balances 的 Core→HyperEVM 真写装配。
 * 前置：确定性 HYPE linked metadata、Core HYPE 余额、HyperEVM RPC 余额/gas 与本地 master signer。
 * 动作：两条 Trade route 都打开 Balances；在 Spot route 提交 0.01 HYPE。
 * 断言：两入口复用同一 Transfer 列；唯一 /exchange sendAsset payload 完整且 canonical；提交后进入「Moving to HyperEVM」等待态。
 * 安全/清理：HL /exchange 与 HyperEVM RPC 全由密闭网 mock 接管，无真实资产移动。
 */
let evmCredited = false;

test.use({
  hlMock: {
    exchange: (action) => {
      if (action.type !== "sendAsset")
        throw new Error(`Unexpected exchange action: ${action.type}`);
      evmCredited = true;
      return { status: "ok", response: { type: "default" } };
    },
  },
});

test(
  "Trade Balances → HYPE transfer → sendAsset payload → 进入到账等待态",
  { tag: "@smoke" },
  async ({ page }) => {
    evmCredited = false;
    await page.route("https://rpc.hyperliquid-testnet.xyz/evm", async (route) => {
      const answer = (request: { id: number; method: string }) => {
        const result =
          request.method === "eth_getBalance"
            ? `0x${(evmCredited ? 1_010_000_000_000_000_000n : 1_000_000_000_000_000_000n).toString(16)}`
            : request.method === "eth_gasPrice"
              ? "0x3b9aca00"
              : request.method === "eth_chainId"
                ? "0x3e6"
                : request.method === "eth_blockNumber"
                  ? "0x10"
                  : request.method === "eth_estimateGas"
                    ? "0x5208"
                    : request.method === "eth_maxPriorityFeePerGas"
                      ? "0x0"
                      : request.method === "eth_getBlockByNumber"
                        ? {
                            number: "0x10",
                            baseFeePerGas: "0x3b9aca00",
                            gasLimit: "0x1c9c380",
                            gasUsed: "0x0",
                            transactions: [],
                          }
                        : request.method === "eth_call"
                          ? // 只读合约调用（余额 / 转发费等）：本旅程不依赖其值，回零字。
                            `0x${"0".repeat(64)}`
                          : null;
        if (result === null) throw new Error(`Unexpected HyperEVM RPC method: ${request.method}`);
        return { jsonrpc: "2.0", id: request.id, result };
      };
      // viem 会把并发读合并成 JSON-RPC batch（数组）；两种形态都要答。
      const body = route.request().postDataJSON() as
        { id: number; method: string } | Array<{ id: number; method: string }>;
      await route.fulfill({ json: Array.isArray(body) ? body.map(answer) : answer(body) });
    });

    for (const route of ["/en-US/trade/BTC", "/en-US/trade/PURR/USDC"]) {
      await page.goto(route);
      await page.getByTestId("tab-balances").click();
      // 官方：列头叫 `Transfer`，单元格按钮文案才是 `Transfer to/from EVM`。
      await expect(page.getByRole("columnheader", { name: "Transfer", exact: true })).toBeVisible();
      await expect(page.getByTestId("core-evm-transfer-action-1105")).toBeVisible();
    }

    await page.getByTestId("core-evm-transfer-action-1105").click();
    await expect(page.getByTestId("core-evm-transfer-dialog")).toBeVisible();
    await expect(page.getByTestId("core-evm-transfer-dialog")).toContainText("HyperEVM");
    await page.getByTestId("core-evm-transfer-amount").fill("0.01");

    const exchangeRequest = page.waitForRequest((request) => {
      if (!request.url().endsWith("/exchange")) return false;
      const body = request.postDataJSON() as { action?: { type?: string } };
      return body.action?.type === "sendAsset";
    });
    await page.getByTestId("core-evm-transfer-confirm").click();

    const body = (await exchangeRequest).postDataJSON() as {
      action: Record<string, unknown>;
    };
    expect(body.action).toMatchObject({
      type: "sendAsset",
      destination: "0x2222222222222222222222222222222222222222",
      sourceDex: "spot",
      destinationDex: "spot",
      token: "HYPE:0x7317beb7cceed72ef0b346074cc8e7ab",
      amount: "0.01",
      fromSubAccount: "",
    });
    // 到账判据自 ADR-0238 起是逐块扫 system tx（eth_getSystemTxsByBlockNumber），本 spec 不 mock 它：
    // 断言到「提交后进入 Moving to HyperEVM 状态页」。到账（succeeded）态另行补 system tx mock（见 SIG-101 偏差）。
    await expect(page.getByRole("dialog", { name: "Transfer EVM · Core" })).toContainText(
      "Moving to HyperEVM",
    );
  },
);
