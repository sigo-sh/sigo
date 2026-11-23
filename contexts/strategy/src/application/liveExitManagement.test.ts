import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { GOLDEN_TEMPLATE_BACKTESTS } from "../testing";
import { FakeLiveAccountReader, FakeLiveTradingGateway } from "../testing/fakeLiveTrading";
import { afterClose, createDeploymentHarness, START } from "./__fixtures__/deploymentHarness";
import type { LiveWriteOutcome } from "./deployment/live/liveTrading";
import { createDeploymentRunner } from "./deployments";
import { saveVersion } from "./strategyScripts";

// 实盘：离场单管理规则调整后，交易所上的仓位级止盈止损随之改变（SIG-199，spec §11.3）。部署推进 seam：SQLite + fake Bot 写端口。
// 第 1 根收盘 85295 开多（止损 10%、止盈 15%，以信号收盘价为基准）；替身按 80000 成交，之后浮盈：
// 第 2 根 84670（+5.84%）止损移到保本 80000；第 3 根 84562（+5.70%）保本不再成立，止盈改到均价上方 7%。

const close = { kind: "observation", id: "close" } as const;
const gain = { kind: "observation", id: "gain" } as const;
const parameter = (id: string) => ({ kind: "parameter", id }) as const;

const DEFINITION = {
  schemaVersion: 1,
  parameters: [
    { id: "breakout", title: "Buy above", kind: "float", defval: 85_000 },
    { id: "even", title: "Breakeven trigger", kind: "float", defval: 5.8 },
    { id: "target", title: "Target trigger", kind: "float", defval: 4 },
  ],
  observations: [
    { id: "close", kind: "price", field: "close" },
    { id: "gain", kind: "gainSinceEntry" },
  ],
  rules: {
    entryExit: [
      {
        id: "buy",
        condition: { kind: "compare", op: "gt", left: close, right: parameter("breakout") },
        action: {
          kind: "open",
          direction: "long",
          entryId: "L",
          exit: {
            id: "L-exit",
            stopLoss: { kind: "percent", value: 10 },
            takeProfit: { kind: "percent", value: 15 },
          },
        },
      },
    ],
    exitManagement: [
      {
        id: "breakeven",
        condition: { kind: "compare", op: "gte", left: gain, right: parameter("even") },
        action: { kind: "moveStop", to: { kind: "breakeven" } },
      },
      {
        id: "target",
        condition: { kind: "compare", op: "gte", left: gain, right: parameter("target") },
        action: { kind: "moveTakeProfit", to: { kind: "percent", value: 7 } },
      },
    ],
  },
};

const protection = (sl: number, tp: number): LiveWriteOutcome => ({
  status: "applied",
  orders: [
    { oid: sl, cloid: null, role: "sl" },
    { oid: tp, cloid: null, role: "tp" },
  ],
});

async function startLive(
  options: { readonly stopLossPct?: number; readonly maxDrawdownPct?: string } = {},
) {
  const h = createDeploymentHarness();
  const gateway = new FakeLiveTradingGateway();
  const live = {
    enabled: true,
    owner: "owner",
    network: "testnet" as const,
    gateway,
    accounts: new FakeLiveAccountReader(),
  };
  const deps = { ...h.deps, live };
  const runner = createDeploymentRunner(deps);
  const [rule] = DEFINITION.rules.entryExit;
  const definition = {
    ...DEFINITION,
    rules: {
      ...DEFINITION.rules,
      entryExit: [
        {
          ...rule!,
          action: {
            ...rule!.action,
            exit: {
              ...rule!.action.exit,
              stopLoss: { kind: "percent", value: options.stopLossPct ?? 10 },
            },
          },
        },
      ],
    },
  };
  const saved = await saveVersion(deps, h.scriptId, { definition });
  if (!saved.ok) throw new Error(JSON.stringify(saved));
  const config = deps.repository.getRunConfig(h.runConfigId)!.config;
  deps.repository.saveBacktest(
    {
      id: crypto.randomUUID(),
      versionId: saved.version.id,
      runConfigId: h.runConfigId,
      config,
      requestedRange: { from: 0, to: 1 },
      range: { from: 0, to: 1 },
      truncated: false,
      dataRevision: 1,
      engineVersion: "test",
      createdAt: START,
      outcome: { status: "completed", result: GOLDEN_TEMPLATE_BACKTESTS["rsi-reversion"].result },
    },
    crypto.randomUUID(),
  );
  // 缺省回撤上限 90%：保底价远在脚本止损之下，交易所上的止损就是脚本的
  const started = await runner.startLive(
    {
      mode: "live",
      versionId: saved.version.id,
      runConfigId: h.runConfigId,
      capital: "1000",
      maxDrawdownPct: options.maxDrawdownPct ?? "90",
    },
    "mobile",
  );
  if (!started.ok) throw new Error(JSON.stringify(started));
  gateway.requests.length = 0;
  const id = started.deployment.id;
  return {
    gateway,
    accounts: live.accounts,
    snapshot: () => deps.deployments.snapshot(id)!,
    advance: async (k: number) => {
      h.at(afterClose(k));
      h.publish(afterClose(k), START);
      gateway.requests.length = 0;
      return runner.advance();
    },
    /** 第 k 根收盘后一分钟的分钟对账。 */
    sync: async (k: number) => {
      h.at(afterClose(k) + 60_000);
      gateway.requests.length = 0;
      return runner.syncLive();
    },
  };
}

describe("实盘：调整离场单改的是交易所上的仓位级止盈止损", () => {
  it("移到保本：先按新止损挂上新的一对、再撤旧的；之后改止盈同样先挂后撤；没变化的根不发单", async () => {
    const live = await startLive();
    live.gateway.outcomes = [
      {
        status: "filled",
        cloid: "open",
        oid: 1,
        filledSize: "0.01172",
        avgPx: "80000",
        fee: "0.2",
      },
      protection(10, 11),
    ];
    expect(await live.advance(1)).toEqual([]);
    expect(live.gateway.requests.map(({ request }) => request.action)).toEqual([
      expect.objectContaining({ kind: "order", side: "buy", reduceOnly: false }),
      // 以信号收盘价 85295 为基准：止损 76765.5、止盈 98089.25，平多向下取到 tick
      { kind: "position_tpsl", coin: "BTC", tpTriggerPx: "98089", slTriggerPx: "76765" },
    ]);

    live.gateway.outcomes = [protection(20, 21), { status: "applied" }];
    expect(await live.advance(2)).toEqual([]);
    expect(live.gateway.requests.map(({ request }) => request.action)).toEqual([
      { kind: "position_tpsl", coin: "BTC", tpTriggerPx: "98089", slTriggerPx: "80000" },
      { kind: "cancel", coin: "BTC", oids: [10, 11] },
    ]);
    expect(live.snapshot().live?.ledger).toMatchObject({
      exits: [{ id: "L-exit", fromEntry: "L", stop: 80_000 }],
      orders: [
        { intentId: "L-exit", role: "sl", oid: 20 },
        { intentId: "L-exit", role: "tp", oid: 21 },
      ],
    });

    live.gateway.outcomes = [protection(30, 31), { status: "applied" }];
    expect(await live.advance(3)).toEqual([]);
    expect(live.gateway.requests.map(({ request }) => request.action)).toEqual([
      // 80000 × 1.07 = 85600；止损仍在保本
      { kind: "position_tpsl", coin: "BTC", tpTriggerPx: "85600", slTriggerPx: "80000" },
      { kind: "cancel", coin: "BTC", oids: [20, 21] },
    ]);

    // 第 4 根 84755（+5.94%）：保本再次成立，止损已在保本，不发单
    expect(await live.advance(4)).toEqual([]);
    expect(live.gateway.requests).toEqual([]);
  });

  it("保底止损更近时先挂保底价；移到保本后保本更近，止损换成保本（仍取离现价近的那个）", async () => {
    // 脚本止损 20%（68236）远于回撤上限 5% 的保底价，开仓后交易所上的止损是保底价
    const live = await startLive({ stopLossPct: 20, maxDrawdownPct: "5" });
    live.gateway.outcomes = [
      {
        status: "filled",
        cloid: "open",
        oid: 1,
        filledSize: "0.01172",
        avgPx: "80000",
        fee: "0.2",
      },
      protection(10, 11),
    ];
    await live.advance(1);
    const opened = live.gateway.requests[1]?.request.action;
    if (opened?.kind !== "position_tpsl") throw new Error(JSON.stringify(opened));
    // 保底价在脚本止损（68236）与均价（80000）之间
    const floor = new BigNumber(opened.slTriggerPx!);
    expect(floor.gt("68236") && floor.lt("80000")).toBe(true);

    live.gateway.outcomes = [protection(20, 21), { status: "applied" }];
    await live.advance(2);
    expect(live.gateway.requests.map(({ request }) => request.action)).toEqual([
      { kind: "position_tpsl", coin: "BTC", tpTriggerPx: "98089", slTriggerPx: "80000" },
      { kind: "cancel", coin: "BTC", oids: [10, 11] },
    ]);
  });

  it.each<[string, LiveWriteOutcome]>([
    ["被交易所拒", { status: "rejected", cloid: null, reason: "Invalid TP/SL price" }],
    ["被 Bot 闸拒", { status: "denied", reasons: ["policy"] }],
  ])(
    "新的一对%s：旧的一对（含保底止损）不撤、留在账本，下一分钟对账先挂新的再撤旧的",
    async (_case, refusal) => {
      const live = await startLive({ stopLossPct: 20, maxDrawdownPct: "5" });
      live.gateway.outcomes = [
        {
          status: "filled",
          cloid: "open",
          oid: 1,
          filledSize: "0.01172",
          avgPx: "80000",
          fee: "0.2",
        },
        protection(10, 11),
      ];
      await live.advance(1);
      const opened = live.gateway.requests[1]?.request.action;
      if (opened?.kind !== "position_tpsl") throw new Error(JSON.stringify(opened));
      const placed = live.snapshot().live!.ledger.protection.tpsl;

      // 第 2 根移到保本：新的一对被拒，撤单不发
      live.gateway.outcomes = [refusal];
      await live.advance(2);
      expect(live.gateway.requests.map(({ request }) => request.action)).toEqual([
        { kind: "position_tpsl", coin: "BTC", tpTriggerPx: "98089", slTriggerPx: "80000" },
      ]);
      expect(live.snapshot().live?.ledger).toMatchObject({
        exits: [{ id: "L-exit", stop: 80_000 }],
        orders: [
          { intentId: "drawdown_floor", role: "sl", oid: 10 },
          { intentId: "L-exit", role: "tp", oid: 11 },
        ],
        protection: { tpsl: placed },
      });

      // 下一分钟对账：仓位对得上，重新先挂新的一对，挂上后才撤旧的（保底那张随旧的一对一起撤，新的一对里止损是保本价）
      live.accounts.position = "0.01172";
      live.accounts.entryPrice = "80000";
      live.gateway.outcomes = [protection(20, 21), { status: "applied" }];
      await live.sync(2);
      expect(live.gateway.requests.map(({ request }) => request.action)).toEqual([
        { kind: "position_tpsl", coin: "BTC", tpTriggerPx: "98089", slTriggerPx: "80000" },
        { kind: "cancel", coin: "BTC", oids: [10, 11] },
      ]);
      expect(live.snapshot().live?.ledger.orders).toEqual([
        expect.objectContaining({ role: "sl", oid: 20 }),
        expect.objectContaining({ role: "tp", oid: 21 }),
      ]);
    },
  );

  it("新的一对回执不带单号、撤旧的没成：两对并存时分钟对账只认领新出现的单号，不把旧的认成新的", async () => {
    const live = await startLive();
    live.gateway.outcomes = [
      {
        status: "filled",
        cloid: "open",
        oid: 1,
        filledSize: "0.01172",
        avgPx: "80000",
        fee: "0.2",
      },
      protection(10, 11),
    ];
    await live.advance(1);
    // 第 2 根移到保本：新的一对挂上了但回执没有单号（HL 回 waitingForTrigger），撤旧的被拒
    live.gateway.outcomes = [
      { status: "applied" },
      { status: "rejected", cloid: null, reason: "Order was never placed" },
    ];
    await live.advance(2);
    expect(live.snapshot().live?.ledger.unclaimedTpsl).toEqual({ tp: "L-exit", sl: "L-exit" });

    live.accounts.position = "0.01172";
    live.accounts.entryPrice = "80000";
    live.accounts.triggers = [
      { oid: 10, role: "sl", triggerPx: "76765" },
      { oid: 11, role: "tp", triggerPx: "98089" },
      { oid: 20, role: "sl", triggerPx: "80000" },
      { oid: 21, role: "tp", triggerPx: "98089" },
    ];
    live.gateway.outcomes = [];
    await live.sync(2);
    const ledger = live.snapshot().live!.ledger;
    expect(ledger.unclaimedTpsl).toBeUndefined();
    expect(ledger.orders.filter((order) => order.oid >= 20)).toEqual([
      expect.objectContaining({ role: "sl", oid: 20 }),
      expect.objectContaining({ role: "tp", oid: 21 }),
    ]);
  });
});
