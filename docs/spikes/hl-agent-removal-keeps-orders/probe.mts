/**
 * Spike（SIGLA-1710）：撤销设备 agent 后，它挂的单还在不在。
 *
 * 官方口径只写到「API wallets are only used to sign」「master account can approve API wallets to sign on behalf of the
 * master account」，以及同名 ApproveAgent / 到期会注销旧 agent：
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets
 * 没写注销后它签过的挂单 / 触发单怎么处理，故 testnet 实测。
 *
 * 步骤：批一把临时 agent `spk1710-x` → 用它挂一张远低于市价的限价买单 + 一张远高于市价的止损触发单（不开仓）→
 * 按 Sigla 的写法撤销（同名 approveAgent 指向零地址、短效 `valid_until`）→ 轮询 `userRole` 到 `missing` →
 * 查 master 的 `frontendOpenOrders` → master 撤单清理。
 *
 * testnet only。master 私钥从 ENV_FILE 的 DEV_WALLET_PK 读，不经 shell、不打印。agent 私钥只在内存。
 */
import { readFileSync, writeFileSync } from "node:fs";

import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const ZERO = "0x0000000000000000000000000000000000000000" as const;
const COIN = "ETH";
const NAME = "spk1710-x";
const transport = new HttpTransport({ isTestnet: true });
const info = new InfoClient({ transport });
const line = readFileSync(process.env.ENV_FILE ?? "", "utf8")
  .split("\n")
  .find((l) => l.startsWith("DEV_WALLET_PK="));
if (!line) throw new Error("DEV_WALLET_PK missing");
const master = privateKeyToAccount(line.slice("DEV_WALLET_PK=".length).trim() as Hex);
const agent = privateKeyToAccount(generatePrivateKey());
const asMaster = new ExchangeClient({ wallet: master, transport, signatureChainId: "0x66eee" });
const asAgent = new ExchangeClient({ wallet: agent, transport });

const log: unknown[] = [];
const record = (step: string, data: unknown) => {
  const entry = { at: new Date().toISOString(), step, data };
  log.push(entry);
  console.log(JSON.stringify(entry));
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const openOrders = async () =>
  (await info.frontendOpenOrders({ user: master.address })).filter((o) => o.coin === COIN);

/** 5 位有效数字 + 小数位上限 6 − szDecimals（spike 用 Number 足够；产品代码走 BigNumber）。 */
function price(value: number, szDecimals: number): string {
  return Number(value.toPrecision(5))
    .toFixed(6 - szDecimals)
    .replace(/\.?0+$/, "");
}

record("master", master.address);
const state = await info.clearinghouseState({ user: master.address });
record("before.account", {
  accountValue: state.marginSummary.accountValue,
  withdrawable: state.withdrawable,
  positions: state.assetPositions.length,
});
const [meta, mids] = await Promise.all([info.meta(), info.allMids()]);
const asset = meta.universe.findIndex((u) => u.name === COIN);
const szDecimals = meta.universe[asset]!.szDecimals;
const mid = Number(mids[COIN]);
const limitPx = price(mid * 0.5, szDecimals);
const triggerPx = price(mid * 1.5, szDecimals);
const worstPx = price(mid * 1.6, szDecimals);
const size = (Math.ceil((12 / Number(limitPx)) * 10 ** szDecimals) / 10 ** szDecimals).toFixed(
  szDecimals,
);
record("plan", { asset, szDecimals, mid, limitPx, triggerPx, worstPx, size });

await asMaster.approveAgent({
  agentAddress: agent.address,
  agentName: `${NAME} valid_until ${Date.now() + 3_600_000}`,
});
record("approve", { agent: agent.address });
await sleep(3000);

const placed = await asAgent.order({
  orders: [
    { a: asset, b: true, p: limitPx, s: size, r: false, t: { limit: { tif: "Gtc" } } },
    {
      a: asset,
      b: true,
      p: worstPx,
      s: size,
      r: false,
      t: { trigger: { isMarket: true, triggerPx, tpsl: "sl" } },
    },
  ],
  grouping: "na",
});
record("order.byAgent", placed.response.data.statuses);
await sleep(2000);
const before = await openOrders();
record("before.openOrders", before);
/** 仓位只比币种与数量：未实现盈亏、仓位价值随标记价变，不是「仓位还在不在」的判据。 */
const positionsOf = async () =>
  (await info.clearinghouseState({ user: master.address })).assetPositions.map(
    ({ position }) => `${position.coin}:${position.szi}`,
  );
const positionsBefore = await positionsOf();
record("before.positions", positionsBefore);

await asMaster.approveAgent({
  agentAddress: ZERO,
  agentName: `${NAME} valid_until ${Date.now() + 3_600_000}`,
});
record("revoke", { agentName: NAME });
let role = "";
for (let i = 0; i < 20 && role !== "missing"; i++) {
  await sleep(3000);
  role = (await info.userRole({ user: agent.address })).role;
  record("revoke.userRole", role);
}
await sleep(3000);
const after = await openOrders();
record("after.openOrders", after);
const positionsAfter = await positionsOf();
record("after.positions", positionsAfter);
record("verdict", {
  agentRole: role,
  ordersBefore: before.map((o) => o.oid),
  ordersAfter: after.map((o) => o.oid),
  ordersKept: before.every((o) => after.some((a) => a.oid === o.oid)),
  positionsUnchanged: JSON.stringify(positionsBefore) === JSON.stringify(positionsAfter),
});

if (after.length > 0) {
  const cancelled = await asMaster.cancel({
    cancels: after.map((o) => ({ a: asset, o: o.oid })),
  });
  record("cleanup.cancel", cancelled.response.data.statuses);
}
await sleep(2000);
record("final.openOrders", await openOrders());
writeFileSync(process.env.OUT ?? "result.json", JSON.stringify(log, null, 2));
