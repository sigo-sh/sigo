import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { OrderRequest, UpdateLeverageRequest } from "@nktkas/hyperliquid/api/exchange";
import { canonicalize } from "@nktkas/hyperliquid/signing";
import BigNumber from "bignumber.js";

import {
  cancel,
  cleanup,
  coin,
  credentials,
  exchange,
  info,
  inspectOid,
  ioc,
  market,
  mode,
  open,
  output,
  ownedOids,
  position,
  record,
  requireAccepted,
  requireEmpty,
  requireRunning,
  snapshot,
  statuses,
  stop,
  type Credentials,
} from "./runtime";
import { assertBudget, decimal, price, selfTest, sizeFor } from "./safety";

async function tpsl(auth: Credentials) {
  const size = await open(auth, "tpsl.open");
  const current = await market();
  const trigger = price(decimal(current.mark).times("0.95"), current.szDecimals);
  const takeProfit = price(decimal(current.mark).times("1.05"), current.szDecimals);
  const action = canonicalize(OrderRequest.entries.action, {
    type: "order",
    orders: [
      {
        a: current.asset,
        b: false,
        p: price(decimal(trigger).times("0.9"), current.szDecimals),
        s: "0",
        r: true,
        t: { trigger: { isMarket: true, triggerPx: trigger, tpsl: "sl" } },
      },
      {
        a: current.asset,
        b: false,
        p: price(decimal(takeProfit).times("0.9"), current.szDecimals),
        s: "0",
        r: true,
        t: { trigger: { isMarket: true, triggerPx: takeProfit, tpsl: "tp" } },
      },
    ],
    grouping: "positionTpsl",
  });
  const reply = await exchange(auth, "tpsl.place.zeroSize", action);
  requireAccepted(reply);
  const initial = await snapshot(auth.user, "tpsl.initial");
  for (const order of initial.frontendOpenOrders) {
    if (order.coin === coin && order.isPositionTpsl) ownedOids.add(order.oid);
  }
  await open(auth, "tpsl.add");
  await snapshot(auth.user, "tpsl.afterAdd");
  requireAccepted(await ioc(auth, "tpsl.partialClose", false, size, true));
  await snapshot(auth.user, "tpsl.afterPartialClose");
  const remaining = position(await snapshot(auth.user, "tpsl.beforeFlat"));
  assert(remaining, "仓位意外消失");
  requireAccepted(
    await ioc(auth, "tpsl.closeAll", false, decimal(remaining.szi).abs().toFixed(), true),
  );
  await delay(1_500);
  await snapshot(auth.user, "tpsl.afterFlat");
  for (const order of initial.frontendOpenOrders.filter((entry) => entry.coin === coin)) {
    record(
      "tpsl.afterFlat.orderStatus",
      await info.orderStatus({ user: auth.user, oid: order.oid }),
    );
  }
}

async function trailing(auth: Credentials) {
  const size = await open(auth, "trailing.open");
  for (const variant of ["immediate", "waiting", "activated", "trigger"] as const) {
    const current = await market();
    // SDK 尚无 trailingStop schema，字段严格按官方 action 顺序；签名仍走 SDK。
    const action = {
      type: "trailingStop",
      asset: current.asset,
      isBuy: false,
      sz: size,
      reduceOnly: true,
      retracement: {
        px:
          variant === "trigger"
            ? decimal("1")
                .shiftedBy(current.szDecimals - 6)
                .toFixed()
            : price(decimal(current.mark).times("0.01"), current.szDecimals),
      },
      activationPx:
        variant === "waiting"
          ? price(decimal(current.mark).times("1.03"), current.szDecimals)
          : variant === "activated"
            ? price(decimal(current.mark).times("0.9999"), current.szDecimals)
            : null,
    };
    assertBudget(size, current.mark);
    const reply = await exchange(auth, `trailing.${variant}`, action);
    requireAccepted(reply);
    assert(
      typeof reply.response === "object" && typeof reply.response.data?.oid === "number",
      "trailingStop 缺少 oid",
    );
    const oid = reply.response.data.oid;
    await inspectOid(auth, oid, `trailing.${variant}.placed`);
    if (variant !== "trigger") {
      await delay(3_000);
      record(`trailing.${variant}.mark`, await market());
      await inspectOid(auth, oid, `trailing.${variant}.observed`);
      await cancel(auth, current.asset, oid, `trailing.${variant}.cancel`);
      await inspectOid(auth, oid, `trailing.${variant}.canceled`);
      continue;
    }
    const end = Date.now() + 120_000;
    while (Date.now() < end) {
      await delay(3_000);
      requireRunning();
      record("trailing.trigger.mark", await market());
      const observed = await inspectOid(auth, oid, "trailing.trigger.observed");
      if (!position(observed)) break;
    }
    record(
      "trailing.trigger.fills",
      (await info.userFills({ user: auth.user })).filter(
        (entry) => entry.coin === coin && ownedOids.has(entry.oid),
      ),
    );
    record(
      "trailing.trigger.historicalOrders",
      (await info.historicalOrders({ user: auth.user })).filter(
        (entry) => entry.order.coin === coin && ownedOids.has(entry.order.oid),
      ),
    );
  }
}

async function iocReceipts(auth: Credentials) {
  const current = await market();
  const book = await info.l2Book({ coin });
  assert(book?.levels[0][0] && book.levels[1][0], "盘口为空");
  record("ioc.empty.book", book);
  const size = sizeFor(current.mark, current.szDecimals);
  // 买价放在最优买价，无法主动吃卖盘；实际回执决定是否确实为零成交。
  const empty = await ioc(auth, "ioc.empty", true, size, false, book.levels[0][0].px);
  const emptyStatus = statuses(empty)[0];
  assert(
    typeof emptyStatus === "object" && emptyStatus.error?.includes("could not immediately match"),
    "零成交 IOC 未复现，见原始回执",
  );
  requireEmpty(await snapshot(auth.user, "ioc.empty.after"));
  for (let attempt = 0; attempt < 30; attempt++) {
    requireRunning();
    const current = await market();
    const book = await info.l2Book({ coin });
    record(`ioc.partial.book.${attempt}`, book);
    const best = book?.levels[1][0];
    if (best) {
      const requested = BigNumber.maximum(
        decimal(best.sz).times("2"),
        decimal("12").div(current.mark),
      )
        .decimalPlaces(current.szDecimals, BigNumber.ROUND_UP)
        .toFixed();
      const notional = decimal(requested).times(current.mark);
      if (notional.gte("10") && notional.lte("30") && decimal(best.sz).isPositive()) {
        // 先开约 $12，避免小额部分成交留下无法在任务预算内清理的碎仓。
        await open(auth, "ioc.partial.seed");
        const reply = await ioc(auth, "ioc.partial", true, requested, false, best.px);
        const entry = statuses(reply)[0];
        if (
          typeof entry === "object" &&
          entry.filled &&
          decimal(entry.filled.totalSz).gt("0") &&
          decimal(entry.filled.totalSz).lt(requested)
        ) {
          record("ioc.partial.confirmed", { requested, filled: entry.filled });
          await inspectOid(auth, entry.filled.oid, "ioc.partial.after");
          return;
        }
        record("ioc.partial.notReproduced", reply);
        return;
      }
    }
    await delay(2_000);
  }
  record("ioc.partial.unobserved", {
    reason: "$10–$30 预算内未找到可部分成交且可按相同预算清理的最优卖档",
  });
}

async function funding(auth: Credentials) {
  const started = Date.now();
  await snapshot(auth.user, "funding.beforeOpen");
  await open(auth, "funding.open");
  await snapshot(auth.user, "funding.afterOpen");
  record("funding.open.fills", await info.userFillsByTime({ user: auth.user, startTime: started }));
  const end = started + 65 * 60_000;
  while (Date.now() < end) {
    await delay(20_000);
    requireRunning();
    const observed = await snapshot(auth.user, "funding.observation");
    const payments = await info.userFunding({ user: auth.user, startTime: started });
    record("funding.payments", payments);
    if (payments.some((entry) => entry.delta.coin === coin)) {
      assert(position(observed), "观察期间仓位消失");
      return;
    }
  }
  throw new Error("65 分钟内未观察到 funding 回执");
}

async function iocCap(auth: Credentials) {
  const size = await open(auth, "ioc.cap.open");
  const requested = decimal(size).times("2").toFixed();
  const reply = await ioc(auth, "ioc.cap.close", false, requested, true);
  requireAccepted(reply);
  const entry = statuses(reply)[0];
  assert(
    typeof entry === "object" &&
      entry.filled &&
      decimal(entry.filled.totalSz).eq(size) &&
      decimal(entry.filled.totalSz).lt(requested),
    "未复现 reduceOnly 裁剪成交",
  );
  record("ioc.cap.confirmed", { requested, filled: entry.filled });
  await inspectOid(auth, entry.filled.oid, "ioc.cap.after");
}

async function main() {
  if (mode === "self-test") {
    await selfTest();
    return;
  }
  const meta = await info.meta();
  record(
    "meta",
    meta.universe.filter((entry) => entry.name === "BTC" || entry.name === "ETH"),
  );
  record("market", await market());
  if (mode === "read") return;
  const auth = credentials();
  const role = await info.userRole({ user: auth.wallet.address });
  record("agent.role", role);
  assert(
    (role.role === "agent" && role.data.user.toLowerCase() === auth.user.toLowerCase()) ||
      (role.role === "user" && auth.wallet.address.toLowerCase() === auth.user.toLowerCase()),
    "签名钱包与指定主账户不匹配",
  );
  const abstraction = await info.userAbstraction({ user: auth.user });
  record("account.abstraction", abstraction);
  const baseline = await snapshot(auth.user, "baseline");
  if (mode === "account") {
    record(
      "account.historicalOrders",
      (await info.historicalOrders({ user: auth.user })).filter(
        (entry) => entry.order.coin === coin,
      ),
    );
    return;
  }
  if (mode !== "cleanup") {
    requireEmpty(baseline);
    const usdc = baseline.spotState.balances.find((entry) => entry.coin === "USDC");
    const available =
      abstraction === "unifiedAccount" && usdc
        ? decimal(usdc.total).minus(usdc.hold)
        : decimal(baseline.state.withdrawable);
    assert(available.gte("40"), "需至少 40 testnet USDC 可用余额");
  }
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      stop();
    });
  }
  try {
    if (mode !== "cleanup") {
      const current = await market();
      requireAccepted(
        await exchange(
          auth,
          "leverage.isolated5x",
          canonicalize(UpdateLeverageRequest.entries.action, {
            type: "updateLeverage",
            asset: current.asset,
            isCross: false,
            leverage: 5,
          }),
        ),
      );
      if (mode === "tpsl") await tpsl(auth);
      if (mode === "trailing") await trailing(auth);
      if (mode === "ioc") await iocReceipts(auth);
      if (mode === "ioc-cap") await iocCap(auth);
      if (mode === "funding") await funding(auth);
    }
  } finally {
    await cleanup(auth, baseline);
  }
}

main()
  .catch((error: unknown) => {
    record("fatal", { message: error instanceof Error ? error.message : "未知错误" });
    process.exitCode = 1;
  })
  .finally(() => {
    if (mode !== "self-test") process.stdout.write(`evidence: ${fileURLToPath(output)}\n`);
  });
