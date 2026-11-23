/**
 * SIGLA-935 spike：testnet 用 CCTP（sendToEvmWithData）/ Legacy（withdraw3）各真实提现一笔，
 * 观察 HL userNonFundingLedgerUpdates 出账形态 + Arbitrum Sepolia 上对 master 的实际入账形态。
 * 走生产 `executeWithdraw`（WithdrawExecutor）+ `createFundsExchange`，签名方是 viem 私钥 provider shim。
 * 用法：复制到 contexts/funds/ 下（相对 import 与 viem 解析按该位置写），
 * `PK=0x... OUT=path.json PLAN=cctp:7,legacy-bridge:6 pnpm exec tsx .spike-withdraw.mts`。
 * WS 可能静默断（第 1 轮实测过），故提交后另开 HTTP 轮询：每 3 s 拉账本与 spot 余额，记录首次出现时刻。
 */
import { writeFileSync } from "node:fs";
import BigNumber from "bignumber.js";

import { createPublicClient, http, parseAbiItem, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrumSepolia } from "viem/chains";

import { NetworkConfig } from "../../packages/shared-kernel/src/network/NetworkConfig";
import { getFundingRoutes } from "./src/domain/FundingRoute";
import { createFundsExchange } from "./src/infrastructure/FundsExchangeClient";
import { readCctpWithdrawFee } from "./src/infrastructure/withdraw/CctpWithdrawFeeReader";
import { executeWithdraw } from "./src/infrastructure/withdraw/WithdrawExecutor";

const INFO = "https://api.hyperliquid-testnet.xyz/info";
const WS_URL = "wss://api.hyperliquid-testnet.xyz/ws";
const account = privateKeyToAccount(process.env.PK as Hex);
const user = account.address.toLowerCase() as Hex;
const pub = createPublicClient({
  chain: arbitrumSepolia,
  transport: http("https://sepolia-rollup.arbitrum.io/rpc"),
});

const provider = {
  async request({ method, params }: { method: string; params?: any }) {
    if (method === "eth_signTypedData_v4") {
      const td = JSON.parse(params[1]);
      const { EIP712Domain: _drop, ...types } = td.types;
      return account.signTypedData({
        domain: td.domain,
        types,
        primaryType: td.primaryType,
        message: td.message,
      });
    }
    throw new Error(`unsupported ${method}`);
  },
};
const wallet = {
  address: user,
  custody: "social",
  label: "spike-pk",
  getEthereumProvider: async () => provider,
  switchChain: async () => {},
} as any;

const net = new NetworkConfig(null);
net.switchNetwork("testnet");
const cctp = getFundingRoutes(net as any, "withdraw", {
  depositRouteId: "cctp",
  withdrawalRouteId: "cctp",
})[0] as any;
const legacy = getFundingRoutes(net as any, "withdraw", {
  depositRouteId: "cctp",
  withdrawalRouteId: "legacy-bridge",
})[0] as any;
const exchange = createFundsExchange(net as any, wallet);
const TOKENS = { circleUsdc: net.getCircleUsdcAddress(), legacyUsdc2: net.getLegacyUsdcAddress() };
const TRANSFER = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);

async function info(body: object, attempts = 4): Promise<any> {
  try {
    const res = await fetch(INFO, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return await res.json();
  } catch (e) {
    if (attempts <= 1) throw e;
    await new Promise((r) => setTimeout(r, 1000));
    return info(body, attempts - 1);
  }
}
const balances = async () => ({
  at: Date.now(),
  spot: await info({ type: "spotClearinghouseState", user }),
  arbitrum: Object.fromEntries(
    await Promise.all(
      Object.entries(TOKENS).map(async ([k, token]) => [
        k,
        String(
          await pub.readContract({
            address: token as Hex,
            abi: [parseAbiItem("function balanceOf(address) view returns (uint256)")],
            functionName: "balanceOf",
            args: [user],
          }),
        ),
      ]),
    ),
  ),
});

const log: any = {
  user,
  startedAt: Date.now(),
  usdcRouting: await info({ type: "usdcRouting" }),
  wsFrames: [],
  withdrawals: [],
  arbitrumTransfers: [],
};
const ws = new WebSocket(WS_URL);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
ws.addEventListener("message", (ev) => {
  const frame = JSON.parse(String(ev.data));
  if (frame.channel === "pong") return;
  log.wsFrames.push({ receivedAt: Date.now(), frame });
  if (frame.channel === "userNonFundingLedgerUpdates") {
    const d = frame.data;
    console.log(
      "WS",
      d.isSnapshot
        ? `snapshot(${d.nonFundingLedgerUpdates.length})`
        : JSON.stringify(d.nonFundingLedgerUpdates),
    );
  }
});
ws.addEventListener("close", (ev) => {
  log.wsClosedAt = Date.now();
  console.log("WS closed", ev.code);
});
const ping = setInterval(() => ws.send(JSON.stringify({ method: "ping" })), 30_000);
ws.send(
  JSON.stringify({
    method: "subscribe",
    subscription: { type: "userNonFundingLedgerUpdates", user },
  }),
);

log.balancesBefore = await balances();
let scanFrom = await pub.getBlockNumber();
log.scanStartBlock = String(scanFrom);

/** 扫 Arbitrum Sepolia 上两种 USDC 对 master 的 Transfer；命中即拉 tx / receipt / block 全量存档。 */
async function scanArbitrum() {
  const head = await pub.getBlockNumber();
  if (head < scanFrom) return;
  for (const [tokenKey, token] of Object.entries(TOKENS)) {
    const logs = await pub.getLogs({
      address: token as Hex,
      event: TRANSFER,
      args: { to: user },
      fromBlock: scanFrom,
      toBlock: head,
    });
    for (const l of logs) {
      const [tx, receipt, block] = await Promise.all([
        pub.getTransaction({ hash: l.transactionHash }),
        pub.getTransactionReceipt({ hash: l.transactionHash }),
        pub.getBlock({ blockNumber: l.blockNumber }),
      ]);
      const item = {
        observedAt: Date.now(),
        tokenKey,
        token,
        txHash: l.transactionHash,
        logIndex: l.logIndex,
        blockNumber: String(l.blockNumber),
        blockTimestampMs: Number(block.timestamp) * 1000,
        from: l.args.from,
        to: l.args.to,
        value: String(l.args.value),
        txFrom: tx.from,
        txTo: tx.to,
        txInputSelector: tx.input.slice(0, 10),
        txInput: tx.input,
        receiptLogs: receipt.logs.map((r) => ({
          address: r.address,
          topics: r.topics,
          data: r.data,
          logIndex: r.logIndex,
        })),
      };
      log.arbitrumTransfers.push(item);
      console.log("ARB", tokenKey, item.value, item.txHash, "from", item.from, "txTo", item.txTo);
    }
  }
  scanFrom = head + 1n;
}

async function waitArrival(tokenKey: string, sinceCount: number, timeoutMs: number) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    await scanArbitrum().catch((e) => console.log("scan error", String(e)));
    if (log.arbitrumTransfers.filter((t: any) => t.tokenKey === tokenKey).length > sinceCount)
      return true;
    await new Promise((r) => setTimeout(r, 4000));
  }
  return false;
}

async function run(route: any, amountUsdc: string, feeUsdc: string | null, tokenKey: string) {
  const before = log.arbitrumTransfers.filter((t: any) => t.tokenKey === tokenKey).length;
  const spot = log.balancesBefore.spot.balances.find((b: any) => b.coin === "USDC");
  const submittedAt = Date.now();
  let response: unknown = null;
  const recording = new Proxy(exchange, {
    get(target: any, prop) {
      const fn = target[prop];
      return typeof fn === "function"
        ? async (...args: any[]) => {
            response = await fn.apply(target, args);
            return response;
          }
        : fn;
    },
  });
  const result = await executeWithdraw({
    exchange: recording,
    route,
    destination: user,
    amountUsdc,
    cctpFeeUsdc: feeUsdc,
    isUnified: true,
    balances: {
      perpWithdrawable: "0",
      maxWithdrawableUsdc: new BigNumber(spot.total).minus(spot.hold).toFixed(),
    },
  });
  const respondedAt = Date.now();
  // 提交后 HTTP 轮询：账本条目首次出现时刻 + spot USDC 余额每次变化（判「HyperCore 已接受」的可观测信号）。
  const polls: any[] = [];
  let polling = true;
  const poller = (async () => {
    let lastSpot = "";
    const seen = new Set<string>();
    while (polling) {
      const at = Date.now();
      const [ledger, spotState] = await Promise.all([
        info({ type: "userNonFundingLedgerUpdates", user, startTime: submittedAt - 60_000 }).catch(() => null),
        info({ type: "spotClearinghouseState", user }).catch(() => null),
      ]);
      for (const u of ledger ?? []) {
        if (seen.has(u.hash)) continue;
        seen.add(u.hash);
        polls.push({ at, kind: "ledger", entry: u });
        console.log("POLL ledger", at, JSON.stringify(u));
      }
      const usdc = spotState?.balances?.find((b: any) => b.coin === "USDC");
      const spotKey = usdc ? `${usdc.total}/${usdc.hold}` : "";
      if (usdc && spotKey !== lastSpot) {
        lastSpot = spotKey;
        polls.push({ at, kind: "spotUsdc", total: usdc.total, hold: usdc.hold });
        console.log("POLL spot", at, spotKey);
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
  })();
  const entry: any = {
    routeId: route.id,
    amountUsdc,
    feeUsdc,
    result,
    submittedAt,
    respondedAt,
    exchangeResponse: response,
  };
  console.log("SUBMIT", JSON.stringify(entry));
  const ok = await waitArrival(tokenKey, before, 20 * 60_000);
  await new Promise((r) => setTimeout(r, 20_000));
  polling = false;
  await poller;
  entry.polls = polls;
  entry.arrived = ok;
  entry.arrivalObservedAt = Date.now();
  log.withdrawals.push(entry);
  console.log(route.id, ok ? "ARRIVED" : "TIMEOUT");
}

try {
  log.cctpWithdrawFeeUsdc = (await readCctpWithdrawFee(cctp)).toFixed();
  console.log("cctp withdraw fee", log.cctpWithdrawFeeUsdc);
  for (const step of (process.env.PLAN ?? "cctp:7,legacy-bridge:6").split(",")) {
    const [routeId, amount] = step.split(":");
    if (routeId === "cctp") await run(cctp, amount!, log.cctpWithdrawFeeUsdc, "circleUsdc");
    else await run(legacy, amount!, null, "legacyUsdc2");
  }
  await new Promise((r) => setTimeout(r, 5000));
  log.httpBackfill = await info({
    type: "userNonFundingLedgerUpdates",
    user,
    startTime: log.startedAt - 60_000,
  });
  log.balancesAfter = await balances();
} catch (e) {
  log.error = String((e as any)?.stack ?? e);
  console.log("ERROR", log.error);
} finally {
  clearInterval(ping);
  ws.close();
  writeFileSync(
    process.env.OUT!,
    JSON.stringify(log, (_k, v) => (typeof v === "bigint" ? String(v) : v), 2),
  );
  console.log("wrote", process.env.OUT);
}
