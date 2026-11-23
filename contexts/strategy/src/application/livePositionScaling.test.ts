import { describe, expect, it } from "vitest";

import { afterClose, H4, LAST_WARM_BAR } from "./__fixtures__/deploymentHarness";
import {
  startLiveHarness,
  startLiveHarnessWithoutSafetyStop,
} from "./__fixtures__/liveDeploymentHarness";
import type { LiveWriteOutcome } from "./deployment/live/liveTrading";

// 实盘加仓 / 减仓（SIG-205，spec §11.3）：部署推进 seam = SQLite + fake Bot 写端口 + fake HL 账户。
// 加仓 = 同向、非只减仓的 IOC；减仓 = 只减仓 IOC。交易所上的仓位级止盈止损是 `s: "0"` 跟随整仓的单子，加减仓之后原样留着
// 管新的数量（testnet 实测见 docs/spikes/strategy-add-reduce/FINDINGS.md），不重挂。部署 1 倍杠杆、初始资金 1000。

/** 第 k 根交易根的收盘时刻。 */
const closeOf = (k: number) => LAST_WARM_BAR + (k + 1) * H4;

const filled = (oid: number, size: string, price: string, fee = "0.08"): LiveWriteOutcome => ({
  status: "filled",
  cloid: `c${oid}`,
  oid,
  filledSize: size,
  avgPx: price,
  fee,
});

const protection: LiveWriteOutcome = {
  status: "applied",
  orders: [
    { oid: 10, cloid: null, role: "sl" },
    { oid: 11, cloid: null, role: "tp" },
  ],
};

/** 第 1 根开多并挂整仓止盈止损（止损 80000、止盈 95000），之后各根按 `then` 加减仓。 */
async function holding(size: string, then: string, fee?: string) {
  const live = await startLiveHarnessWithoutSafetyStop(
    `if (n === 1) {
  strategy.entry('L', 'long', { qty: ${size}, qty_type: 'fixed' });
  strategy.exit('X', 'L', { stop: 80000, limit: 95000 });
}
${then}`,
  );
  live.gateway.outcomes = [filled(1, size, "85000", fee), protection];
  await live.advance(1);
  live.gateway.requests.length = 0;
  return live;
}

const actions = (live: Awaited<ReturnType<typeof holding>>) =>
  live.gateway.requests.map(({ request }) => request.action);

describe("实盘加仓 / 减仓的下单映射", () => {
  it("加仓发同向非只减仓 IOC、减仓发只减仓 IOC；整仓止盈止损不重挂，账本均价按量加权、减仓单独记一笔交易", async () => {
    const live = await holding(
      "0.002",
      `if (n === 2) strategy.add('L', { qty: 0.002, qty_type: 'fixed', reason: 'Add' });
if (n === 3) strategy.close('L', { qty_percent: 50, reason: 'Trim' });`,
    );

    live.gateway.outcomes = [filled(2, "0.002", "84700")];
    await live.advance(2);
    expect(actions(live)).toEqual([
      {
        kind: "order",
        coin: "BTC",
        side: "buy",
        size: "0.002",
        type: "ioc",
        limitPx: null,
        reduceOnly: false,
      },
    ]);
    expect(live.snapshot().live?.ledger).toMatchObject({
      position: { entryId: "L", direction: "long", size: "0.004", entryPrice: "84850" },
      orders: [
        { intentId: "X", role: "sl", oid: 10 },
        { intentId: "X", role: "tp", oid: 11 },
      ],
    });

    live.gateway.requests.length = 0;
    live.gateway.outcomes = [filled(3, "0.002", "84500")];
    await live.advance(3);
    expect(actions(live)).toEqual([
      {
        kind: "order",
        coin: "BTC",
        side: "sell",
        size: "0.002",
        type: "ioc",
        limitPx: null,
        reduceOnly: true,
      },
    ]);
    expect(live.snapshot().live?.ledger).toMatchObject({
      position: { entryId: "L", size: "0.002", entryPrice: "84850" },
      orders: [
        { intentId: "X", role: "sl", oid: 10 },
        { intentId: "X", role: "tp", oid: 11 },
      ],
    });
    expect(live.deps.deployments.eventsOfKind(live.id, "trade")).toEqual([
      {
        kind: "trade",
        time: closeOf(3),
        trade: expect.objectContaining({
          entryId: "L",
          size: "0.002",
          entryPrice: "84850",
          exitPrice: "84500",
          exitReason: "Trim",
          partial: true,
        }),
      },
    ]);
    // 推送：开仓、加仓、减仓各一条，加仓 / 减仓不推成开仓 / 平仓（SIG-205）
    expect(
      live.notices
        .filter((notice) => notice.deploymentId === live.id)
        .map(({ kind, time }) => [kind, time]),
    ).toEqual([
      ["live_opened", closeOf(1)],
      ["live_added", closeOf(2)],
      ["live_reduced", closeOf(3)],
    ]);
  });

  it("加仓的购买力只看本仓之外的可用保证金：1 倍杠杆、已用 849.8，按收盘 84670 最多再加 150 ÷ 84670 = 0.00177", async () => {
    const live = await holding(
      "0.01",
      "if (n === 2) strategy.add('L', { qty: 0.01, qty_type: 'fixed' });",
      "0.2",
    );
    live.gateway.outcomes = [filled(2, "0.00177", "84670")];
    await live.advance(2);
    expect(actions(live)).toEqual([expect.objectContaining({ side: "buy", size: "0.00177" })]);
  });

  it("部分减仓名义不到 $10 先跳过（HL 拒单）；整仓平掉不受这个下限", async () => {
    const live = await holding(
      "0.0002",
      `if (n === 2) strategy.close('L', { qty_percent: 50 });
if (n === 3) strategy.close('L');`,
    );
    await live.advance(2);
    expect(actions(live)).toEqual([]);
    expect(live.deps.deployments.eventsOfKind(live.id, "live_skipped")).toEqual([
      {
        kind: "live_skipped",
        time: closeOf(2),
        intentId: "L",
        reason: "notional_below_minimum",
      },
    ]);
    live.gateway.outcomes = [filled(3, "0.0002", "84500")];
    await live.advance(3);
    expect(actions(live)).toEqual([
      expect.objectContaining({ side: "sell", size: "0.0002", reduceOnly: true }),
    ]);
  });

  it("加仓占 Bot 每分钟额度、在额度用满时顺延；同一根先发的减仓不占额度，照发", async () => {
    const live = await holding(
      "0.004",
      `if (n === 2) {
  strategy.close('L', { qty_percent: 50, reason: 'Trim' });
  strategy.add('L', { qty: 0.001, qty_type: 'fixed', reason: 'Add' });
}`,
    );
    live.gateway.state.policy.perMinuteActionLimit = 1;
    live.deps.deployments.saveLiveOpenSpends([{ at: afterClose(2) - 1_000, actions: 1 }]);
    live.gateway.outcomes = [filled(2, "0.002", "84600")];
    await live.advance(2);
    expect(actions(live)).toEqual([
      expect.objectContaining({ side: "sell", size: "0.002", reduceOnly: true }),
    ]);
    expect(live.deps.deployments.eventsOfKind(live.id, "live_deferred")).toEqual([
      { kind: "live_deferred", time: closeOf(2), intentId: "L", until: afterClose(2) + 60_000 },
    ]);
  });

  it("kill switch 在收盘之后才拉下：Bot 拒掉加仓（非只减仓），同一根的减仓（只减仓）照发", async () => {
    const live = await holding(
      "0.004",
      `if (n === 2) {
  strategy.add('L', { qty: 0.001, qty_type: 'fixed' });
  strategy.close('L', { qty_percent: 50 });
}`,
    );
    live.gateway.outcomes = [
      { status: "denied", reasons: ["kill_switch"] },
      filled(3, "0.002", "84600"),
    ];
    await live.advance(2);
    expect(actions(live)).toEqual([
      expect.objectContaining({ side: "buy", size: "0.001", reduceOnly: false }),
      expect.objectContaining({ side: "sell", size: "0.002", reduceOnly: true }),
    ]);
    expect(live.deps.deployments.eventsOfKind(live.id, "rejected_signal")).toEqual([
      { kind: "rejected_signal", time: closeOf(2), intentId: "L", reasons: ["kill_switch"] },
    ]);
    expect(live.snapshot().live?.ledger.position).toMatchObject({ size: "0.002" });
  });
});

describe("实盘加仓后重算保底止损", () => {
  it("回撤上限 30%：保底价并进仓位级止损；加仓改了数量就按新的数量、均价重算，整对先挂新的再撤旧的", async () => {
    // 脚本止损 50000 远在保底价之下，交易所上的止损取保底价。开仓 0.01 @ 85000（手续费 0.2）：保底价 =
    // 85000 − (999.8 − 1000 × 70%) ÷ 0.01 = 55020。第 1 根收盘 85295 把最高权益推到 1002.75；第 2 根按收盘 84670 加 0.00177
    // （手续费 0.04）：均价 84950.37…，保底价 = 均价 − (999.76 − 1002.75 × 70%) ÷ 0.01177 = 59645.70…，往现价方向取整 59646。
    const live = await startLiveHarness(
      `if (n === 1) {
  strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });
  strategy.exit('X', 'L', { stop: 50000 });
}
if (n === 2) strategy.add('L', { qty: 0.01, qty_type: 'fixed' });`,
    );
    live.gateway.outcomes = [filled(1, "0.01", "85000", "0.2"), protection];
    await live.advance(1);
    expect(actions(live).at(-1)).toEqual({
      kind: "position_tpsl",
      coin: "BTC",
      tpTriggerPx: null,
      slTriggerPx: "55020",
    });

    live.gateway.requests.length = 0;
    live.gateway.outcomes = [
      filled(2, "0.00177", "84670", "0.04"),
      { status: "applied", orders: [{ oid: 20, cloid: null, role: "sl" }] },
      { status: "applied" },
    ];
    await live.advance(2);
    expect(actions(live)).toEqual([
      expect.objectContaining({ kind: "order", side: "buy", size: "0.00177", reduceOnly: false }),
      { kind: "position_tpsl", coin: "BTC", tpTriggerPx: null, slTriggerPx: "59646" },
      { kind: "cancel", coin: "BTC", oids: [10, 11] },
    ]);
  });
});

describe("带激活价的追踪止损：加减仓后重挂", () => {
  // 第 1 根收盘 85295 开多 0.004、挂追踪止损（回撤 500，激活价 85300：还没到，照带激活价挂）。第 5 根收盘 85432 越过激活价
  //（HL 上这张追踪止损已经激活）；第 6 根加仓 / 减半，数量变了要重挂——不再带已越过的激活价，否则 Bot 以 price_would_cross 拒。
  const trailing = (activationPx: string | null) => ({
    kind: "trailing_stop",
    coin: "BTC",
    retracementPx: "500",
    activationPx,
  });
  const placed = (oid: number): LiveWriteOutcome => ({
    status: "applied",
    orders: [{ oid, cloid: null, role: "trailing" }],
  });

  async function trailingHolding(then: string, activation = 85_300) {
    const live = await startLiveHarnessWithoutSafetyStop(
      `if (n === 1) {
  strategy.entry('L', 'long', { qty: 0.004, qty_type: 'fixed' });
  strategy.exit('T', 'L', { trail_offset: 500, trail_price: ${activation} });
}
${then}`,
    );
    live.gateway.outcomes = [filled(1, "0.004", "85000"), placed(30)];
    await live.advance(1);
    expect(actions(live).at(-1)).toEqual(trailing(String(activation)));
    for (let k = 2; k <= 5; k++) {
      live.gateway.requests.length = 0;
      await live.advance(k);
      expect(actions(live)).toEqual([]);
    }
    live.gateway.requests.length = 0;
    return live;
  }

  it("激活后加仓：先按新数量挂不带激活价的追踪止损、再撤旧的，不被拒、不计连拒", async () => {
    const live = await trailingHolding(
      "if (n === 6) strategy.add('L', { qty: 0.002, qty_type: 'fixed' });",
    );
    live.gateway.outcomes = [filled(2, "0.002", "86000"), placed(31), { status: "applied" }];
    await live.advance(6);
    expect(actions(live)).toEqual([
      expect.objectContaining({ kind: "order", side: "buy", size: "0.002", reduceOnly: false }),
      trailing(null),
      { kind: "cancel", coin: "BTC", oids: [30] },
    ]);
    expect(live.deps.deployments.eventsOfKind(live.id, "rejected_signal")).toEqual([]);
    expect(live.snapshot().live).toMatchObject({
      rejections: 0,
      ledger: { position: { size: "0.006" }, orders: [{ role: "trailing", oid: 31 }] },
    });
  });

  it("激活后减半：同样按剩下的数量重挂、不带激活价", async () => {
    const live = await trailingHolding("if (n === 6) strategy.close('L', { qty_percent: 50 });");
    live.gateway.outcomes = [filled(2, "0.002", "86000"), placed(31), { status: "applied" }];
    await live.advance(6);
    expect(actions(live)).toEqual([
      expect.objectContaining({ kind: "order", side: "sell", size: "0.002", reduceOnly: true }),
      trailing(null),
      { kind: "cancel", coin: "BTC", oids: [30] },
    ]);
    expect(live.deps.deployments.eventsOfKind(live.id, "rejected_signal")).toEqual([]);
    expect(live.snapshot().live?.ledger.position).toMatchObject({ size: "0.002" });
  });

  it("收盘没越过、但 mark 已越过激活价（Bot 拒 price_would_cross）：不推被拒、不计连拒，下一分钟对账不带激活价重挂", async () => {
    // 激活价 86100：第 6 根收盘 86039 没到，按带激活价重挂；替身 Bot 按 mark 判已越过而拒
    const live = await trailingHolding(
      "if (n === 6) strategy.add('L', { qty: 0.002, qty_type: 'fixed' });",
      86_100,
    );
    live.gateway.outcomes = [
      filled(2, "0.002", "86000"),
      { status: "denied", reasons: ["price_would_cross"] },
    ];
    await live.advance(6);
    expect(actions(live)).toEqual([
      expect.objectContaining({ kind: "order", side: "buy", size: "0.002" }),
      trailing("86100"),
    ]);
    expect(live.deps.deployments.eventsOfKind(live.id, "rejected_signal")).toEqual([]);
    expect(live.snapshot().live?.rejections ?? 0).toBe(0);

    live.gateway.requests.length = 0;
    live.gateway.outcomes = [placed(31), { status: "applied" }];
    live.at(afterClose(6) + 60_000);
    await live.runner.syncLive();
    expect(actions(live)).toEqual([trailing(null), { kind: "cancel", coin: "BTC", oids: [30] }]);
    expect(live.snapshot().live?.ledger.orders).toEqual([
      expect.objectContaining({ role: "trailing", oid: 31 }),
    ]);
  });
});
