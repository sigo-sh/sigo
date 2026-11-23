import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

import { OrderRequest } from "@nktkas/hyperliquid/api/exchange";
import { canonicalize } from "@nktkas/hyperliquid/signing";
import BigNumber from "bignumber.js";

/* eslint-disable import-x/no-relative-packages -- spike 复用相邻探针的入口，不经 workspace 包名解析。 */
import {
  accepted,
  cleanup,
  coinPosition,
  credentials,
  delay,
  exchange,
  hlPrice,
  info,
  iocOrder,
  market,
  positionTpslOrder,
  preflight,
  setIsolatedLeverage,
  snapshot,
  statusesOf,
  type Probe,
} from "../strategy-add-reduce/hl.ts";

/* eslint-enable import-x/no-relative-packages -- 相邻探针仅经上面的入口导入。 */

const coin = process.argv[2] ?? "AVAX";
assert(["SOL", "AVAX"].includes(coin));
const mode = process.argv[3] ?? "results";
assert(["results", "dust", "edge"].includes(mode));
const output = new URL(
  `./${mode}-${new Date().toISOString().replaceAll(":", "-")}.jsonl`,
  import.meta.url,
);
const probe: Probe = {
  coin,
  output: output.pathname,
  ownedOids: new Set(),
  record(label, value) {
    appendFileSync(
      output,
      JSON.stringify({ time: new Date().toISOString(), label, value })
        .replace(/(?:0x)?[\da-f]{64}/gi, "<redacted-64-hex>")
        .replace(/0x[\da-f]{40}/gi, "<address>") + "\n",
    );
    process.stdout.write(label + "\n");
  },
};

async function run() {
  const envFile = process.env["HL_ENV_FILE"];
  assert(envFile, "请设置 HL_ENV_FILE");
  const auth = credentials();
  const expected = parseEnv(readFileSync(envFile, "utf8"))["HL_TESTNET_TEST_ADDRESS"];
  assert(expected?.toLowerCase() === auth.user.toLowerCase(), "测试账户不匹配");
  const initial = await preflight(probe, auth);
  const cloids = [1, 2, 3].map(() => `0x${randomBytes(16).toString("hex")}` as const);
  const current = await market(coin);
  const mark = new BigNumber(current.mark);
  const units = (notional: number) =>
    new BigNumber(notional).div(mark).decimalPlaces(current.szDecimals, BigNumber.ROUND_UP);
  const exit = async (index: number, size: BigNumber, price: BigNumber) => {
    const trigger = hlPrice(price, current.szDecimals, "sell");
    const reply = await exchange(
      probe,
      auth,
      `tier.${index}`,
      canonicalize(OrderRequest.entries.action, {
        type: "order",
        grouping: "na",
        orders: [
          {
            a: current.asset,
            b: false,
            r: true,
            s: size.toFixed(),
            p: hlPrice(trigger.times("0.9"), current.szDecimals, "sell").toFixed(),
            c: cloids[index]!,
            t: { trigger: { tpsl: "tp", triggerPx: trigger.toFixed(), isMarket: true } },
          },
        ],
      }),
    );
    const status = await info.orderStatus({ user: auth.user, oid: cloids[index]! });
    probe.record(`tier.${index}.status`, status);
    if (status.status === "order") probe.ownedOids.add(status.order.order.oid);
    return statusesOf(reply)[0];
  };
  const sl = hlPrice(mark.times("0.9"), current.szDecimals, "sell").toFixed();
  try {
    accepted(await exchange(probe, auth, "leverage", setIsolatedLeverage(current, 2)));
    accepted(
      await exchange(probe, auth, "open", iocOrder(current, "buy", units(36).toFixed(), false)),
    );
    const opened = await snapshot(probe, auth.user, "opened");
    const held = coinPosition(probe, opened);
    assert(held && new BigNumber(held.szi).gte(units(24)), "开仓成交不足以挂两档");
    accepted(await exchange(probe, auth, "protect", positionTpslOrder(current, { tp: null, sl })));
    if (mode !== "results") {
      const [, contexts] = await info.metaAndAssetCtxs();
      const latest = contexts[current.asset]!;
      const beyond = BigNumber.max(latest.markPx, latest.midPx ?? latest.markPx).times("1.0003");
      const outcome = await exit(0, units(mode === "dust" ? 5 : 10.4), beyond);
      assert(typeof outcome === "string" || (outcome !== undefined && !outcome.error));
      const label = mode === "dust" ? "dust" : "activation";
      for (let attempt = 0; attempt < 60; attempt++) {
        const status = await info.orderStatus({ user: auth.user, oid: cloids[0]! });
        assert(status.status === "order");
        if (status.order.status !== "open" || attempt === 59) {
          probe.record(`${label}.lastStatus`, status);
          const fills = await info.userFillsByTime({
            user: auth.user,
            startTime: status.order.order.timestamp,
          });
          probe.record(
            `${label}.fills`,
            fills.filter((fill) => fill.oid === status.order.order.oid),
          );
          break;
        }
        await delay(800);
      }
      return;
    }
    for (const [index, notional, multiplier] of [
      [0, 5, "1.2"],
      [1, 12, "1.25"],
      [2, 12, "1.3"],
    ] as const) {
      const outcome = await exit(index, units(notional), mark.times(multiplier));
      assert(outcome !== undefined);
      if (index !== 0) assert(typeof outcome === "string" || !outcome.error, "正常档被拒");
    }
    const protectedPosition = await snapshot(probe, auth.user, "protected");
    for (const order of protectedPosition.frontendOpenOrders) {
      if (order.coin === coin && order.isPositionTpsl && order.triggerPx === sl)
        probe.ownedOids.add(order.oid);
    }
    assert(
      protectedPosition.frontendOpenOrders.filter(
        (order) =>
          order.coin === coin && order.reduceOnly && order.isTrigger && !order.isPositionTpsl,
      ).length >= 2,
    );
    accepted(await exchange(probe, auth, "flatten", iocOrder(current, "sell", held.szi, true)));
    await delay(1500);
    const flat = await snapshot(probe, auth.user, "after-flatten");
    assert.equal(coinPosition(probe, flat), undefined);
    for (const [index, cloid] of cloids.entries())
      probe.record(`flat.${index}.status`, await info.orderStatus({ user: auth.user, oid: cloid }));
  } finally {
    try {
      const orders = await info.frontendOpenOrders({ user: auth.user });
      for (const order of orders) {
        if (order.coin !== coin) continue;
        if (
          (order.cloid && cloids.some((cloid) => cloid === order.cloid)) ||
          (order.isPositionTpsl && new BigNumber(order.triggerPx).eq(sl))
        )
          probe.ownedOids.add(order.oid);
      }
    } finally {
      await cleanup(probe, auth, initial);
    }
  }
}

run().catch((error: unknown) => {
  probe.record("probe.failed", { name: error instanceof Error ? error.name : "unknown" });
  process.stderr.write("实测失败，检查脱敏记录的最后一步。\n");
  process.exitCode = 1;
});
