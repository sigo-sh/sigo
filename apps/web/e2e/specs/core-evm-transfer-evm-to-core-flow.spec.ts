import {
  isHex,
  parseTransaction,
  recoverTransactionAddress,
  type Hex,
  type TransactionSerialized,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { E2E_DEV_PK } from "../devIdentity";
import { expect, test } from "../fixtures/test";

function requireOnlyRawTransaction(transactions: readonly Hex[]): TransactionSerialized {
  const [transaction] = transactions;
  if (!transaction) throw new Error("EVM→Core mock 未收到 raw transaction");
  return transaction as TransactionSerialized;
}

/**
 * 场景：fresh origin 的 Trade Balances 从 HyperEVM 转回 HyperCore Spot。
 * 前置：sigla.network 不存在；DEV target=testnet；HYPE 双侧余额与 HyperEVM RPC 全部密闭 mock。
 * 动作：打开 HYPE transfer，切换 EVM→Spot，提交 0.01 HYPE。
 * 断言：唯一 raw transaction 发往 mock RPC；receipt 成功且 Core 余额增长后 UI 成功。
 * 安全/清理：network guard 禁止出网；eth_sendRawTransaction 只由 page.route mock 接收。
 */
test("fresh storage → EVM→Core mock receipt/balance confirmed", async ({ page }) => {
  const account = privateKeyToAccount(E2E_DEV_PK);
  const txHash = `0x${"ab".repeat(32)}`;
  const blockHash = `0x${"cd".repeat(32)}`;
  const zeroHash = `0x${"00".repeat(32)}`;
  const zeroBloom = `0x${"00".repeat(256)}`;
  const transferValueWei = 10_000_000_000_000_000n;
  const gasUsed = 22_804n;
  const gasPriceWei = 100_000_000n;
  const initialEvmBalanceWei = 1_000_000_000_000_000_000n;
  const expectedEvmBalanceWei = initialEvmBalanceWei - transferValueWei - gasUsed * gasPriceWei;
  const coreSpotState = (total: string) => ({
    balances: [{ coin: "HYPE", token: 1105, total, hold: "0.0", entryNtl: "0.0" }],
  });
  let transactionSubmitted = false;
  const rawTransactions: Hex[] = [];
  const coreHypeReads: string[] = [];

  await page.addInitScript(() => localStorage.removeItem("sigla.network"));

  await page.route("https://rpc.hyperliquid-testnet.xyz/evm", async (route) => {
    const request = route.request().postDataJSON() as {
      readonly id: number;
      readonly method: string;
      readonly params?: readonly unknown[];
    };
    const ok = (result: unknown) => ({ jsonrpc: "2.0", id: request.id, result });
    let response: object;
    switch (request.method) {
      case "eth_getBalance":
        response = ok(
          `0x${(transactionSubmitted ? expectedEvmBalanceWei : initialEvmBalanceWei).toString(16)}`,
        );
        break;
      case "eth_gasPrice":
        response = ok("0x5f5e100");
        break;
      case "eth_fillTransaction":
        response = {
          jsonrpc: "2.0",
          id: request.id,
          error: { code: -32601, message: "Method not found" },
        };
        break;
      case "eth_getTransactionCount":
        response = ok("0x0");
        break;
      case "eth_getBlockByNumber":
        response = ok({
          hash: blockHash,
          parentHash: zeroHash,
          sha3Uncles: zeroHash,
          miner: "0x0000000000000000000000000000000000000000",
          stateRoot: zeroHash,
          transactionsRoot: zeroHash,
          receiptsRoot: zeroHash,
          logsBloom: zeroBloom,
          difficulty: "0x0",
          number: "0x1",
          gasLimit: "0x2dc6c0",
          gasUsed: "0x0",
          timestamp: "0x1",
          extraData: "0x",
          mixHash: zeroHash,
          nonce: "0x0000000000000000",
          baseFeePerGas: "0x5f5e100",
          size: "0x1",
          uncles: [],
          transactions: [],
        });
        break;
      case "eth_maxPriorityFeePerGas":
        response = ok("0x0");
        break;
      case "eth_estimateGas":
        response = ok("0x5914");
        break;
      case "eth_sendRawTransaction": {
        const raw = request.params?.[0];
        if (typeof raw !== "string" || !isHex(raw)) {
          throw new Error("EVM→Core mock 缺 raw transaction");
        }
        rawTransactions.push(raw);
        transactionSubmitted = true;
        response = ok(txHash);
        break;
      }
      case "eth_getTransactionReceipt":
        response = ok({
          transactionHash: txHash,
          transactionIndex: "0x0",
          blockHash,
          blockNumber: "0x1",
          from: account.address,
          to: "0x2222222222222222222222222222222222222222",
          cumulativeGasUsed: "0x5914",
          gasUsed: "0x5914",
          contractAddress: null,
          logs: [],
          logsBloom: zeroBloom,
          status: "0x1",
          effectiveGasPrice: "0x5f5e100",
          type: "0x2",
        });
        break;
      case "eth_blockNumber":
        response = ok("0x2");
        break;
      default:
        throw new Error(`Unexpected HyperEVM RPC method: ${request.method}`);
    }
    await route.fulfill({ json: response });
  });

  await page.route(/hyperliquid-testnet\.xyz\/info$/, async (route) => {
    const request = route.request().postDataJSON() as { readonly type?: string };
    // 到账判据 = HL 账本里 HYPE system address → master 的 spotTransfer（SIGLA-952 持久 Flow）。
    if (request.type === "userNonFundingLedgerUpdates") {
      await route.fulfill({
        json: transactionSubmitted
          ? [
              {
                time: Date.now(),
                hash: `0x${"ef".repeat(32)}`,
                delta: {
                  type: "spotTransfer",
                  token: "HYPE",
                  amount: "0.01",
                  usdcValue: "0.0",
                  user: "0x2222222222222222222222222222222222222222",
                  destination: account.address.toLowerCase(),
                  fee: "0.0",
                  nativeTokenFee: "0.0",
                  nonce: null,
                },
              },
            ]
          : [],
      });
      return;
    }
    if (request.type !== "spotClearinghouseState") {
      await route.fallback();
      return;
    }
    const coreHype = transactionSubmitted ? "2.777416" : "2.767416";
    coreHypeReads.push(coreHype);
    await route.fulfill({ json: coreSpotState(coreHype) });
  });

  await page.goto("/en-US/trade/BTC");
  expect(await page.evaluate(() => localStorage.getItem("sigla.network"))).toBeNull();
  await page.getByTestId("tab-balances").click();
  await page.getByTestId("core-evm-transfer-action-1105").click();
  // 方向由 From/To 卡间的「Switch direction」切换（默认 HyperCore → HyperEVM）。
  await page.getByRole("button", { name: "Switch direction" }).click();
  await expect(page.getByTestId("core-evm-transfer-dialog")).toContainText(/From\s*HyperEVM/);
  await page.getByTestId("core-evm-transfer-amount").fill("0.01");
  await expect(page.getByTestId("core-evm-transfer-confirm")).toBeEnabled();
  await page.getByTestId("core-evm-transfer-confirm").click();

  await expect(page.getByTestId("core-evm-transfer-succeeded")).toBeVisible();
  expect(rawTransactions).toHaveLength(1);
  const rawTransaction = requireOnlyRawTransaction(rawTransactions);
  const transaction = parseTransaction(rawTransaction);
  expect(transaction).toMatchObject({
    type: "eip1559",
    chainId: 998,
    to: "0x2222222222222222222222222222222222222222",
    value: transferValueWei,
  });
  await expect(recoverTransactionAddress({ serializedTransaction: rawTransaction })).resolves.toBe(
    account.address,
  );
  // 成功态以回执替换表单（511c0323a）；回到表单（方向保留）再断言源余额已刷新。
  await page.getByTestId("core-evm-transfer-new").click();
  await expect(page.getByTestId("core-evm-transfer-dialog")).toContainText(
    // 1 − 0.01 − 22804 × 1e-10 = 0.9899977196；余额展示向下截到 8 位（不高估可用额）。
    /From\s*HyperEVM.*0\.98999771 HYPE.*To\s*HyperCore/,
  );
  // 到账后至少重读一次 Core 余额（到账改由账本条目判定，SIGLA-952，不再靠轮询余额变化）。
  expect(coreHypeReads.filter((balance) => balance === "2.777416").length).toBeGreaterThanOrEqual(
    1,
  );
});
