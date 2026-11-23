import assert from "node:assert/strict";

import BigNumber from "bignumber.js";

import {
  accepted,
  cancelOrders,
  cleanup,
  coinPosition,
  delay,
  exchange,
  hlPrice,
  info,
  iocOrder,
  market,
  positionTpsl,
  positionTpslOrder,
  preflight,
  requireHeld,
  setIsolatedLeverage,
  snapshot,
  statusesOf,
  type Credentials,
  type Market,
  type Probe,
  type Snapshot,
} from "./hl";
import {
  applyReceipt,
  emptyLiveLedger,
  ensureLiveExitOrders,
  evaluate,
  keyLiveActions,
  ledgerMargin,
  LEVERAGE,
  liquidationFromMargin,
  LiveLedger,
  marketSpec,
  plan,
  type LivePlannedWrite,
  type LiveWriteOutcome,
  type MarketSpec,
} from "./strategy";

// SIG-205 产品链路实测：第 1 根开多（整仓止盈止损 ±10%）→ 第 2 根加仓 → 第 3 根减半 → 让整仓止损立即触发。策略侧全走产品代码
// （strategy.ts）；这里只把规划出的写翻成 HL action（同 Bot 写管线的 wire 口径）、把 HL 回执翻回契约回执，并逐根核对：
// 交易所上的仓位级止盈止损没有重挂、仓位数量与均价同账本、HL 报的逐仓保证金与强平价同产品公式。

let seq = 0;
/** 每根最后一笔成交（价、量、手续费），给核对用。 */
const fills = new Map<string, { size: string; price: string; fee: string }>();
const lastFill = (result: { readonly label: string }) => fills.get(result.label) ?? null;

/** 一笔写翻成 HL action 发出去，回执翻成契约回执（成交的手续费按 HL userFills 补齐）。 */
async function submit(
  probe: Probe,
  auth: Credentials,
  label: string,
  write: LivePlannedWrite,
  current: Market,
): Promise<LiveWriteOutcome> {
  const action = write.request.action;
  if (action.kind === "cancel") {
    accepted(await exchange(probe, auth, label, cancelOrders(current, action.oids)));
    return { status: "applied" };
  }
  if (action.kind === "position_tpsl") {
    accepted(
      await exchange(
        probe,
        auth,
        label,
        positionTpslOrder(current, { tp: action.tpTriggerPx, sl: action.slTriggerPx }),
      ),
    );
    // 回执是 waitingForTrigger、不带 oid，同 Bot：等对账认领
    return { status: "applied" };
  }
  assert(action.kind === "order" && action.type === "ioc", `本实验不发 ${action.kind}`);
  const [status] = accepted(
    await exchange(
      probe,
      auth,
      label,
      iocOrder(current, action.side, action.size, action.reduceOnly),
    ),
  );
  assert(typeof status === "object" && status.filled !== undefined, `${label} 没成交`);
  await delay(1_500);
  const matched = (await info.userFills({ user: auth.user })).filter(
    (fill) => fill.oid === status.filled!.oid,
  );
  const fee = matched.reduce((sum, fill) => sum.plus(fill.fee), new BigNumber(0));
  probe.record(`${label}.fills`, matched);
  fills.set(label.split(".")[0]!, {
    size: status.filled.totalSz,
    price: status.filled.avgPx,
    fee: fee.toFixed(),
  });
  return {
    status: "filled",
    cloid: `probe-${status.filled.oid}`,
    oid: status.filled.oid,
    filledSize: status.filled.totalSz,
    avgPx: status.filled.avgPx,
    fee: fee.toFixed(),
  };
}

/** 发一根的写：按回执记账；仓位级止盈止损挂上后按交易所上的挂单认领 oid（同分钟对账）。 */
async function submitAll(
  probe: Probe,
  auth: Credentials,
  label: string,
  ledger: LiveLedger,
  writes: readonly LivePlannedWrite[],
  current: Market,
) {
  for (const [index, write] of writes.entries()) {
    const outcome = await submit(
      probe,
      auth,
      `${label}.${index}.${write.request.action.kind}`,
      write,
      current,
    );
    probe.record(`${label}.${index}.events`, applyReceipt(ledger, write, outcome));
  }
  await delay(1_500);
  const after = await snapshot(probe, auth.user, `${label}.after`);
  const tpsl = positionTpsl(probe, after);
  ledger.claimTpsl(tpsl.map(({ oid, role }) => ({ oid, role })));
  return { after, tpsl };
}

/** 这根收盘：求值 → 规划下单 → 发 → 再按账本补挂 / 换整仓止盈止损（同 liveAdvance 的 exits 阶段）。 */
async function bar(
  probe: Probe,
  auth: Credentials,
  label: string,
  ledger: LiveLedger,
  spec: MarketSpec,
  params: Record<string, number>,
) {
  const current = await market(probe.coin);
  const intents = evaluate(current.mark, ledger, params);
  probe.record(`${label}.intents`, intents);
  const orders = plan(ledger, intents, spec, current.mark, seq);
  seq += orders.writes.length;
  probe.record(`${label}.plan`, orders);
  assert.equal(orders.skipped.length, 0, `${label} 有跳过的单子`);
  await submitAll(probe, auth, `${label}.orders`, ledger, orders.writes, current);
  const exits = ensureLiveExitOrders(ledger.snapshot(), spec, null);
  const writes = keyLiveActions(exits.actions, {
    deploymentId: "sig-205-probe",
    barOpenTime: Date.now(),
    coin: spec.coin,
    leverage: LEVERAGE,
    equity: ledger.equity(current.mark).toFixed(),
    seq,
  });
  seq += writes.length;
  probe.record(
    `${label}.exitPlan`,
    writes.map(({ request }) => request.action),
  );
  const placed = await submitAll(probe, auth, `${label}.exits`, ledger, writes, current);
  return { label, orders, exitWrites: writes, ...placed };
}

/** HL 报的该币仓位：数量、均价、逐仓保证金（不含未实现盈亏）、强平价。 */
function hlPosition(probe: Probe, label: string, after: Snapshot) {
  const position = coinPosition(probe, after);
  assert(
    position !== undefined && position.leverage.type === "isolated",
    `${label} 没读到逐仓仓位`,
  );
  return {
    size: new BigNumber(position.szi).toFixed(),
    entryPrice: new BigNumber(position.entryPx).toFixed(),
    // 逐仓的 rawUsd = 逐仓保证金 − 仓位名义（按均价），所以不含未实现盈亏的保证金 = rawUsd + 数量 × 均价
    isolatedMargin: new BigNumber(position.leverage.rawUsd)
      .plus(new BigNumber(position.szi).times(position.entryPx))
      .toFixed(),
    liquidationPrice: position.liquidationPx,
  };
}
type HlPosition = ReturnType<typeof hlPosition>;

/**
 * 逐根核对：数量与均价同账本；强平价 = 把 HL 报的逐仓保证金代入产品公式（liquidations 文档公式）；逐仓保证金与账本的差额
 * 记下来，换算成「新增那笔按什么价计初始保证金」（HL 按成交时的 mark，产品按成交价）。
 */
function compare(
  probe: Probe,
  label: string,
  hl: HlPosition,
  ledger: LiveLedger,
  spec: MarketSpec,
  fill: { readonly size: string; readonly price: string } | null,
) {
  const ours = ledgerMargin(ledger, spec);
  const fromHlMargin = liquidationOf(hl, spec);
  const liquidationGap = new BigNumber(fromHlMargin ?? "0").minus(hl.liquidationPrice ?? "0").abs();
  const marginGap = new BigNumber(hl.isolatedMargin).minus(ours.isolatedMargin);
  const impliedMarginPrice =
    fill === null ? null : marginGap.times(LEVERAGE).div(fill.size).plus(fill.price).toFixed(6);
  probe.record(`${label}.compare`, {
    hl,
    ours,
    liquidationFromHlMargin: fromHlMargin,
    liquidationGap,
    marginGap,
    fill,
    impliedMarginPrice,
  });
  assert.equal(ours.size, hl.size, `${label} 数量不一致`);
  assert(new BigNumber(ours.entryPrice).eq(hl.entryPrice), `${label} 均价不一致`);
  assert(liquidationGap.lte("0.000001"), `${label} 强平价差 ${liquidationGap.toFixed()}`);
  if (fill !== null) {
    // 隐含价与成交价相差不到 0.5%：差额只来自 mark 与成交价之差
    const drift = new BigNumber(impliedMarginPrice!).minus(fill.price).abs().div(fill.price);
    assert(drift.lt("0.005"), `${label} 保证金差额解释不了：隐含价 ${impliedMarginPrice}`);
  }
}

function liquidationOf(hl: HlPosition, spec: MarketSpec) {
  return liquidationFromMargin(
    { size: hl.size, entryPrice: hl.entryPrice, isolatedMargin: hl.isolatedMargin },
    spec,
  );
}

export async function run(probe: Probe, auth: Credentials) {
  const baseline = await preflight(probe, auth);
  try {
    const first = await market(probe.coin);
    probe.record("market", first);
    const spec = marketSpec(probe.coin, first.szDecimals, first.maxLeverage);
    accepted(
      await exchange(probe, auth, "leverage.isolated5x", setIsolatedLeverage(first, LEVERAGE)),
    );
    const size = new BigNumber(12)
      .div(first.mark)
      .decimalPlaces(first.szDecimals, BigNumber.ROUND_UP)
      .toNumber();
    assert(new BigNumber(size).times(first.mark).lte(15), "单笔名义须 ≤ $15");
    const ledger = new LiveLedger(emptyLiveLedger("1000"));

    // 第 1 根：开多 + 整仓止盈止损
    const opened = await bar(probe, auth, "bar1", ledger, spec, { Size: size });
    await requireHeld(probe, auth, "bar1");
    assert.equal(opened.tpsl.length, 2, "整仓止盈止损应挂上两张");
    assert(
      opened.tpsl.every((order) => new BigNumber(order.sz).isZero()),
      "应是 sz 0 的整仓单",
    );
    const hl1 = hlPosition(probe, "bar1", opened.after);
    compare(probe, "bar1", hl1, ledger, spec, lastFill(opened));

    // 第 2 根：加仓。整仓止盈止损不重挂（同 oid），仍是 sz 0，管加仓后的 2 倍数量
    const added = await bar(probe, auth, "bar2", ledger, spec, { Size: size, "Add below": 1e9 });
    await requireHeld(probe, auth, "bar2");
    assert.deepEqual(
      added.orders.writes.map(({ request }) => request.action),
      [
        {
          kind: "order",
          coin: probe.coin,
          side: "buy",
          size: String(size),
          type: "ioc",
          limitPx: null,
          reduceOnly: false,
        },
      ],
    );
    assert.equal(added.exitWrites.length, 0, "加仓后不应重挂整仓止盈止损");
    assert.deepEqual(
      added.tpsl.map(({ oid }) => oid).sort(),
      opened.tpsl.map(({ oid }) => oid).sort(),
      "整仓止盈止损应原样留着",
    );
    const hl2 = hlPosition(probe, "bar2", added.after);
    compare(probe, "bar2", hl2, ledger, spec, lastFill(added));

    // 第 3 根：减半（只减仓），整仓止盈止损同样不动
    const reduced = await bar(probe, auth, "bar3", ledger, spec, {
      Size: size,
      "Trim below": 1e9,
    });
    await requireHeld(probe, auth, "bar3");
    assert.deepEqual(
      reduced.orders.writes.map(({ request }) => request.action),
      [
        {
          kind: "order",
          coin: probe.coin,
          side: "sell",
          size: String(size),
          type: "ioc",
          limitPx: null,
          reduceOnly: true,
        },
      ],
    );
    assert.equal(reduced.exitWrites.length, 0, "减仓后不应重挂整仓止盈止损");
    assert.deepEqual(
      reduced.tpsl.map(({ oid }) => oid).sort(),
      opened.tpsl.map(({ oid }) => oid).sort(),
      "整仓止盈止损应原样留着",
    );
    const hl3 = hlPosition(probe, "bar3", reduced.after);
    compare(probe, "bar3", hl3, ledger, spec, null);
    // 减仓：HL 剩余保证金 =（1 − 减仓比例）×（减仓前保证金 − 平仓费），用 HL 自己的前后值核对（产品账本同一规则）
    const reduceFee = lastFill(reduced)!.fee;
    const expected = new BigNumber(hl2.isolatedMargin)
      .minus(reduceFee)
      .times(hl3.size)
      .div(hl2.size);
    const reduceGap = expected.minus(hl3.isolatedMargin).abs();
    probe.record("bar3.reduceMargin", {
      before: hl2.isolatedMargin,
      fee: reduceFee,
      expected: expected.toFixed(),
      hl: hl3.isolatedMargin,
      gap: reduceGap.toFixed(),
    });
    assert(reduceGap.lte("0.000001"), `减仓后保证金不是按比例释放：差 ${reduceGap.toFixed()}`);
    probe.record("ledger", ledger.snapshot());

    // 第 4 步：另挂一张现价上方的整仓止损让它立即触发（多头止损 ≥ mark 即触发）：平掉的是整个剩余仓位，产品挂的那对随之撤掉
    const current = await market(probe.coin);
    const trigger = hlPrice(new BigNumber(current.mark).times("1.01"), current.szDecimals, "buy");
    const fired = await exchange(
      probe,
      auth,
      "fire",
      positionTpslOrder(current, { tp: null, sl: trigger.toFixed() }),
    );
    probe.record("fire.statuses", statusesOf(fired));
    await delay(4_000);
    const afterFire = await snapshot(probe, auth.user, "fire.after");
    const closing = (await info.userFills({ user: auth.user })).filter(
      (fill) => fill.coin === probe.coin && fill.dir === "Close Long",
    )[0];
    probe.record("fire.fill", closing);
    assert(coinPosition(probe, afterFire) === undefined, "止损触发后仓位应清零");
    assert.equal(positionTpsl(probe, afterFire).length, 0, "仓位清零后整仓止盈止损应随之撤掉");
    assert.equal(closing?.sz, String(size), "止损应平掉整个剩余仓位");
    probe.record("result", { verified: true });
  } finally {
    await cleanup(probe, auth, baseline);
  }
}
