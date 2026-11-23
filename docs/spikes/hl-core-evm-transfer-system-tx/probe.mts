/**
 * Spike（SIGLA-952）：普通 linked ERC-20 与 HYPE native 的 Spot→EVM 到账 system tx 形态 + 能否读到执行状态。
 *
 * 做法：测试账户（DEV_WALLET_PK，testnet）各签 1 笔 sendAsset：
 *   - PURR（token index 1，linked ERC-20）→ system address `0x2000…0001`
 *   - HYPE（token index 1105，native）→ `0x2222…2222`
 * 提交前记链头，提交后逐块 `eth_getSystemTxsByBlockNumber` 找 from = 两个 system address 的 system tx，
 * 对命中的 hash 依次试 `eth_getTransactionReceipt` / `eth_getTransactionByHash` / `eth_getBlockReceipts`，
 * 并按 Transfer topic 扫 PURR 合约的 `eth_getLogs`。
 * 回程（EVM→Core）：PURR `transfer(0x2000…0001, 0.5)`、HYPE 原生 value 0.002 → `0x2222…`，
 * 记 receipt，再拉 `userNonFundingLedgerUpdates` 看 HyperCore 侧入账条目形态。
 *
 * 用法：复制到 packages/shared-kernel/ 下（借它的 @nktkas/hyperliquid 与 viem），
 *   `DEV_WALLET_PK=0x... OUT=path.json pnpm exec tsx .spike-core-evm.mts`
 */
import { writeFileSync } from "node:fs";

import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  erc20Abi,
  http,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

const RPC = "https://rpc.hyperliquid-testnet.xyz/evm";
const PURR_SYSTEM = "0x2000000000000000000000000000000000000001";
const HYPE_SYSTEM = "0x2222222222222222222222222222222222222222";
const PURR_CONTRACT = "0xa9056c15938f9aff34cd497c722ce33db0c2fd57";
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

const transport = new HttpTransport({ isTestnet: true });
const info = new InfoClient({ transport });
const wallet = privateKeyToAccount(process.env.DEV_WALLET_PK as Hex);
const exchange = new ExchangeClient({ wallet, transport, signatureChainId: "0x66eee" });

const log: Array<Record<string, unknown>> = [];
const json = (value: unknown) =>
  JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? v.toString() : v), 2);
const record = (entry: Record<string, unknown>) => {
  log.push({ at: new Date().toISOString(), ...entry });
  console.log(json(entry));
};

let rpcId = 0;
async function rpc(method: string, params: unknown[]): Promise<unknown> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const response = await fetch(RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
    });
    const body = (await response.json()) as { result?: unknown; error?: { code: number } };
    if (body.error?.code === -32005 || response.status === 429) {
      await new Promise((r) => setTimeout(r, 2_000 * (attempt + 1)));
      continue;
    }
    if (body.error) return { error: body.error };
    return body.result;
  }
  return { error: "rate limited" };
}
const hex = (n: bigint) => `0x${n.toString(16)}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const tokens = (await info.spotMeta()).tokens;
const purr = tokens.find((t) => t.index === 1)!;
const hype = tokens.find((t) => t.index === 1105)!;
record({ step: "wallet", address: wallet.address });

const probeStartedAt = Date.now();
const startBlock = BigInt((await rpc("eth_blockNumber", [])) as string);
record({ step: "startBlock", block: startBlock.toString() });

for (const [token, destination, amount] of [
  [purr, PURR_SYSTEM, "1"],
  [hype, HYPE_SYSTEM, "0.01"],
] as const) {
  const signedAt = Date.now();
  const res = await exchange.sendAsset({
    destination,
    sourceDex: "spot",
    destinationDex: "spot",
    token: `${token.name}:${token.tokenId}`,
    amount,
    fromSubAccount: "",
  });
  record({ step: "sendAsset", token: token.name, destination, amount, signedAt, res });
}

// 扫 [startBlock-2, startBlock+90]，每块读 system tx。
const hits: Array<{ block: bigint; tx: Record<string, unknown> }> = [];
let block = startBlock - 2n;
const end = startBlock + 90n;
while (block <= end && hits.length < 2) {
  const head = BigInt((await rpc("eth_blockNumber", [])) as string);
  if (block > head) {
    await sleep(1_000);
    continue;
  }
  const txs = (await rpc("eth_getSystemTxsByBlockNumber", [hex(block)])) as unknown;
  if (Array.isArray(txs)) {
    for (const tx of txs as Array<Record<string, unknown>>) {
      const from = String(tx.from).toLowerCase();
      if (from === PURR_SYSTEM || from === HYPE_SYSTEM) {
        hits.push({ block, tx });
        record({ step: "systemTx", block: block.toString(), tx });
      }
    }
  }
  block += 1n;
  await sleep(250);
}

for (const { block: hitBlock, tx } of hits) {
  const hash = tx.hash as string;
  record({ step: "receipt", hash, result: await rpc("eth_getTransactionReceipt", [hash]) });
  record({ step: "byHash", hash, result: await rpc("eth_getTransactionByHash", [hash]) });
  const blockReceipts = (await rpc("eth_getBlockReceipts", [hex(hitBlock)])) as unknown;
  record({
    step: "blockReceipts",
    block: hitBlock.toString(),
    count: Array.isArray(blockReceipts) ? blockReceipts.length : blockReceipts,
    matching: Array.isArray(blockReceipts)
      ? (blockReceipts as Array<Record<string, unknown>>).filter(
          (r) => String(r.transactionHash).toLowerCase() === hash.toLowerCase(),
        )
      : null,
  });
  const blockInfo = (await rpc("eth_getBlockByNumber", [hex(hitBlock), false])) as Record<
    string,
    unknown
  >;
  record({
    step: "block",
    block: hitBlock.toString(),
    timestamp: blockInfo?.timestamp,
    txCount: Array.isArray(blockInfo?.transactions) ? blockInfo.transactions.length : null,
  });
}

record({
  step: "purrTransferLogs",
  result: await rpc("eth_getLogs", [
    {
      address: PURR_CONTRACT,
      fromBlock: hex(startBlock - 2n),
      toBlock: hex(block),
      topics: [TRANSFER_TOPIC],
    },
  ]),
});

// 回程：EVM→Core。
const chain = defineChain({
  id: 998,
  name: "HyperEVM testnet",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});
const evmPublic = createPublicClient({ chain, transport: http(RPC) });
const evmWallet = createWalletClient({ account: wallet, chain, transport: http(RPC) });
const purrBack = await evmWallet.sendTransaction({
  to: PURR_CONTRACT,
  data: encodeFunctionData({
    abi: erc20Abi,
    functionName: "transfer",
    args: [PURR_SYSTEM, 5n * 10n ** 17n],
  }),
});
record({ step: "evmToCore:purr", hash: purrBack });
record({
  step: "evmToCore:purr:receipt",
  receipt: await evmPublic.waitForTransactionReceipt({ hash: purrBack }),
});
const hypeBack = await evmWallet.sendTransaction({ to: HYPE_SYSTEM, value: 2n * 10n ** 15n });
record({ step: "evmToCore:hype", hash: hypeBack });
record({
  step: "evmToCore:hype:receipt",
  receipt: await evmPublic.waitForTransactionReceipt({ hash: hypeBack }),
});
await sleep(8_000);
record({
  step: "ledger",
  entries: await info.userNonFundingLedgerUpdates({
    user: wallet.address,
    startTime: probeStartedAt - 5_000,
  }),
});

if (process.env.OUT) writeFileSync(process.env.OUT, json(log));
