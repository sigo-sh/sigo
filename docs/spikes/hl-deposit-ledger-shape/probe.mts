/**
 * SIGLA-927 spike：testnet 用 CCTP / Legacy 各真实充值一笔，观察 HL userNonFundingLedgerUpdates 入账形态。
 * 走生产 `executeDeposit`（DepositExecutor）+ viem 私钥 provider shim；WS 与 HTTP 回填各录一份原始 payload。
 * 用法：复制到 contexts/funds/ 下（相对 import 与 viem 解析按该位置写），
 * `PK=0x... OUT=path.json pnpm exec tsx .spike-ledger.mts`。
 */
import { writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrumSepolia } from "viem/chains";
import { NetworkConfig } from "../../packages/shared-kernel/src/network/NetworkConfig";
import { getFundingRoutes } from "./src/domain/FundingRoute";
import { executeDeposit } from "./src/infrastructure/deposit/DepositExecutor";
import { readCctpDepositFee } from "./src/infrastructure/deposit/CctpFeeReader";

const INFO = "https://api.hyperliquid-testnet.xyz/info";
const WS_URL = "wss://api.hyperliquid-testnet.xyz/ws";
const account = privateKeyToAccount(process.env.PK as Hex);
const user = account.address;
const rpc = http("https://sepolia-rollup.arbitrum.io/rpc");
const pub = createPublicClient({ chain: arbitrumSepolia, transport: rpc });
const wal = createWalletClient({ account, chain: arbitrumSepolia, transport: rpc });

const provider = {
  async request({ method, params }: { method: string; params?: any }) {
    if (method === "eth_signTypedData_v4") {
      const td = JSON.parse(params[1]);
      const { EIP712Domain: _drop, ...types } = td.types;
      const message = { ...td.message, value: BigInt(td.message.value), validAfter: BigInt(td.message.validAfter), validBefore: BigInt(td.message.validBefore) };
      return account.signTypedData({ domain: td.domain, types, primaryType: td.primaryType, message });
    }
    if (method === "eth_sendTransaction") {
      const [tx] = params;
      return wal.sendTransaction({ to: tx.to, data: tx.data });
    }
    throw new Error(`unsupported ${method}`);
  },
};
const wallet = {
  address: user.toLowerCase(),
  custody: "social",
  label: "spike-pk",
  getEthereumProvider: async () => provider,
  switchChain: async () => {},
} as any;

const net = new NetworkConfig(null);
net.switchNetwork("testnet");
const routes = getFundingRoutes(net as any, "deposit", { depositRouteId: "cctp", withdrawalRouteId: "cctp" });
const cctp = routes.find((r) => r.id === "cctp")!;
const legacy = routes.find((r) => r.id === "legacy-bridge")!;

async function info(body: object) {
  const res = await fetch(INFO, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return res.json();
}
const balances = async () => ({
  at: Date.now(),
  perp: await info({ type: "clearinghouseState", user }),
  spot: await info({ type: "spotClearinghouseState", user }),
});

const log: any = { user, startedAt: Date.now(), wsFrames: [] as any[], deposits: [] as any[] };
const ws = new WebSocket(WS_URL);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
ws.addEventListener("message", (ev) => {
  const frame = JSON.parse(String(ev.data));
  if (frame.channel === "pong") return;
  log.wsFrames.push({ receivedAt: Date.now(), frame });
  if (frame.channel === "userNonFundingLedgerUpdates") {
    const d = frame.data;
    console.log("WS", d.isSnapshot ? `snapshot(${d.nonFundingLedgerUpdates.length})` : JSON.stringify(d.nonFundingLedgerUpdates));
  }
});
const ping = setInterval(() => ws.send(JSON.stringify({ method: "ping" })), 30_000);
ws.send(JSON.stringify({ method: "subscribe", subscription: { type: "userNonFundingLedgerUpdates", user } }));

log.balancesBefore = await balances();

function liveUpdates() {
  return log.wsFrames.filter((f: any) => f.frame.channel === "userNonFundingLedgerUpdates" && !f.frame.data.isSnapshot)
    .flatMap((f: any) => f.frame.data.nonFundingLedgerUpdates.map((u: any) => ({ receivedAt: f.receivedAt, ...u })));
}
async function waitLive(count: number, timeoutMs: number) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (liveUpdates().length >= count) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

async function run(route: any, amountUsdc: string, feeUsdc: string | null, expectLive: number) {
  const submittedAt = Date.now();
  const result = await executeDeposit({ wallet, route, amountUsdc, cctpFeeUsdc: feeUsdc });
  const receipt = await pub.waitForTransactionReceipt({ hash: result.txHash });
  const block = await pub.getBlock({ blockNumber: receipt.blockNumber });
  const entry = {
    routeId: route.id, amountUsdc, feeUsdc, netUsdc: result.netUsdc, submittedAt,
    txHash: result.txHash, status: receipt.status, blockNumber: String(receipt.blockNumber),
    blockTimestampMs: Number(block.timestamp) * 1000,
  };
  console.log("TX", entry);
  const ok = await waitLive(expectLive, 15 * 60_000);
  log.deposits.push({ ...entry, credited: ok, creditedObservedAt: Date.now() });
  console.log(route.id, ok ? "credited" : "TIMEOUT");
}

try {
  await run(legacy, "5", null, 1);
  log.cctpFeeUsdc = (await readCctpDepositFee(cctp.deposit.feeApiUrl)).toFixed();
  console.log("cctp fee", log.cctpFeeUsdc);
  await run(cctp, "6", log.cctpFeeUsdc, liveUpdates().length + 1);
  await new Promise((r) => setTimeout(r, 5000));
  log.httpBackfill = await info({ type: "userNonFundingLedgerUpdates", user, startTime: log.startedAt - 60_000 });
  log.balancesAfter = await balances();
} finally {
  clearInterval(ping);
  ws.close();
  writeFileSync(process.env.OUT!, JSON.stringify(log, null, 2));
  console.log("wrote", process.env.OUT);
}
