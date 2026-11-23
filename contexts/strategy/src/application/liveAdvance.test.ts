import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { StrategyPushIntentSchema } from "@sigla/notifications/contract";

import { strategyPushIntent } from "../domain/deployment/notices";
import { GOLDEN_TEMPLATE_BACKTESTS } from "../testing";
import { FakeLiveAccountReader, FakeLiveTradingGateway } from "../testing/fakeLiveTrading";
import {
  afterClose,
  createDeploymentHarness,
  H4,
  LAST_WARM_BAR,
  START,
  WARM_BARS,
} from "./__fixtures__/deploymentHarness";
import type { LiveWriteOutcome } from "./deployment/live/liveTrading";
import { createDeploymentRunner, deploymentView, nextDeploymentWake } from "./deployments";

const count = `state.n = (typeof state.n === 'number' ? state.n : 0) + 1; const n = state.n - ${WARM_BARS};`;
const filled: LiveWriteOutcome = {
  status: "filled",
  cloid: "c1",
  oid: 1,
  filledSize: "0.01",
  avgPx: "85000",
  fee: "0.2",
};
const protection: LiveWriteOutcome = {
  status: "applied",
  orders: [
    { oid: 10, cloid: null, role: "sl" },
    { oid: 11, cloid: null, role: "tp" },
  ],
};

async function setup(source: string, startedAt = START) {
  const h = createDeploymentHarness();
  h.at(startedAt);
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
  const versionId = h.version(`${count}\n${source}`);
  const config = deps.repository.getRunConfig(h.runConfigId)!.config;
  deps.repository.saveBacktest(
    {
      id: crypto.randomUUID(),
      versionId,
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
  // 这组用例不验保底止损（SIGLA-2270 另测）：回撤上限放到 90%，1 倍杠杆、多仓的小仓位算不出保底价，开仓后不多挂一张；
  // 空仓位照样会挂（见反手用例）
  const started = await runner.startLive(
    { mode: "live", versionId, runConfigId: h.runConfigId, capital: "1000", maxDrawdownPct: "90" },
    "mobile",
  );
  if (!started.ok) throw new Error(JSON.stringify(started));
  gateway.requests.length = 0;
  const id = started.deployment.id;
  const advance = async (k: number, fundingThrough = START) => {
    h.at(afterClose(k));
    h.publish(afterClose(k), fundingThrough);
    return runner.advance();
  };
  return {
    ...h,
    deps,
    runner,
    live,
    gateway,
    id,
    advance,
    snapshot: () => deps.deployments.snapshot(id)!,
    view: () => deploymentView(deps, id)!,
  };
}

describe("实盘收盘推进：SQLite + fake Bot", () => {
  it.each([
    {
      name: "先写 entry",
      risk: 1,
      quotes: ", limit: 85000",
      size: "0.01",
      fillPx: "85000",
      firstExit: "",
    },
    {
      name: "同根替换止损",
      risk: 1,
      quotes: ", limit: 85000",
      size: "0.01",
      fillPx: "85000",
      firstExit: 'strategy.exit("stop", "L", { stop: 80000 });',
    },
    {
      name: "购买力封顶",
      risk: 10,
      quotes: ", limit: 85000",
      size: "0.01176",
      fillPx: "85000",
      firstExit: "",
    },
    { name: "市价次根跳空", risk: 1, quotes: "", size: "0.00772", fillPx: "85296", firstExit: "" },
  ])(
    "$name 时模拟和实盘按同根止损及决策价算出相同数量",
    async ({ risk, quotes, size, fillPx, firstExit }) => {
      const source = `if (n === 1) {
      ${firstExit}
      strategy.entry("L", "long", { qty: ${risk}, qty_type: "risk"${quotes} });
      strategy.exit("stop", "L", { stop: 84000 });
    }`;
      const live = await setup(source);
      live.gateway.outcome =
        quotes === ""
          ? { ...filled, avgPx: fillPx, filledSize: size }
          : { status: "resting", oid: 1, cloid: "c1" };
      if (quotes === "") live.gateway.outcomes = [live.gateway.outcome, protection];
      expect(await live.advance(1)).toEqual([]);
      expect(live.gateway.requests[0]?.request.action).toEqual({
        kind: "order",
        coin: "BTC",
        side: "buy",
        size,
        type: quotes === "" ? "ioc" : "gtc",
        limitPx: quotes === "" ? null : "85000",
        reduceOnly: false,
      });

      const paper = createDeploymentHarness();
      const deployment = await paper.start(`${count}\n${source}`, { capital: "1000" });
      await paper.advanceTo(afterClose(2));
      expect(paper.deps.deployments.eventsOfKind(deployment.id, "fill")).toMatchObject([
        { fill: { action: "open", price: fillPx, size } },
      ]);
    },
  );

  it("实盘通知不下单，重跑不重发，部署静音后压住规则通知", async () => {
    const h = await setup('strategy.notify("private-rule-id");');
    expect(h.notices).toEqual([]);
    expect(await h.advance(1)).toEqual([]);
    expect(await h.advance(1)).toEqual([]);
    expect(h.gateway.requests).toEqual([]);
    expect(h.notices).toEqual([
      {
        kind: "rule_notification",
        coin: "BTC",
        deploymentId: h.id,
        scriptName: "counting",
        time: LAST_WARM_BAR + 2 * H4,
      },
    ]);
    const userId = "11111111-1111-4111-8111-111111111111";
    const intent = strategyPushIntent(userId, h.notices[0]!, afterClose(1));
    expect(StrategyPushIntentSchema.parse(intent)).toEqual({
      v: 1,
      kind: "strategy",
      userId,
      deploymentId: h.id,
      intentId: `strategy:${h.id}:rule_notification:${LAST_WARM_BAR + 2 * H4}`,
      coin: "BTC",
      scriptName: "counting",
      notice: "rule_notification",
      expiresAt: expect.any(String),
    });
    await h.runner.mute(h.id, true);
    expect(await h.advance(2)).toEqual([]);
    expect(h.notices).toHaveLength(1);
    expect(h.gateway.requests).toEqual([]);
    expect(h.deps.deployments.eventsOfKind(h.id, "rule_notification")).toEqual([
      { kind: "rule_notification", time: LAST_WARM_BAR + 2 * H4, ruleId: "private-rule-id" },
      { kind: "rule_notification", time: LAST_WARM_BAR + 3 * H4, ruleId: "private-rule-id" },
    ]);
  });

  it.each([
    {
      name: "同 id 平仓后重开",
      source:
        'if (n === 2) strategy.close("L"); if (n === 3) strategy.entry("L", "long", { qty: 1, qty_type: "risk" });',
      lastBar: 3,
    },
    {
      name: "反手止损在错误的一侧",
      source:
        'if (n === 2) { strategy.exit("stop", "L", { stop: 80000 }); strategy.entry("L", "short", { qty: 1, qty_type: "risk" }); }',
      lastBar: 2,
    },
  ])("$name 时两种部署只平旧仓并记录无效风险止损", async ({ source, lastBar }) => {
    const code = `
if (n === 1) {
  strategy.entry("L", "long", { qty: 0.01, qty_type: "fixed" });
  strategy.exit("stop", "L", { stop: 80000 });
}
${source}`;
    const live = await setup(code);
    live.gateway.outcomes = [filled, protection];
    expect(await live.advance(1)).toEqual([]);
    live.live.accounts.position = "0.01";
    live.live.accounts.entryPrice = "85000";
    live.gateway.outcomes = [{ ...filled, oid: 2, cloid: "close" }];
    expect(await live.advance(2)).toEqual([]);
    if (lastBar === 3) {
      live.live.accounts.position = "0";
      live.live.accounts.entryPrice = null;
      expect(await live.advance(3)).toEqual([]);
    }
    expect(
      live.gateway.requests.flatMap(({ request }) =>
        request.action.kind === "order" ? [request.action.reduceOnly] : [],
      ),
    ).toEqual([false, true]);
    expect(live.deps.deployments.eventsOfKind(live.id, "live_skipped")).toMatchObject([
      { intentId: "L", reason: "invalid_risk_stop" },
    ]);

    const paper = createDeploymentHarness();
    const deployment = await paper.start(`${count}\n${code}`, { capital: "1000" });
    await paper.advanceTo(afterClose(lastBar + 1));
    expect(paper.deps.deployments.eventsOfKind(deployment.id, "fill")).toMatchObject([
      { fill: { action: "open", orderId: "L" } },
      { fill: { action: "close", orderId: "L" } },
    ]);
    expect(paper.deps.deployments.eventsOfKind(deployment.id, "skipped")).toMatchObject([
      { order: { orderId: "L", reason: "invalid_risk_stop" } },
    ]);
  });

  it("止损取整后等于开仓价时，模拟和实盘都跳过风险单", async () => {
    const source = `if (n === 1) {
      strategy.exit("stop", "L", { stop: 85000.1 });
      strategy.entry("L", "long", { qty: 1, qty_type: "risk", limit: 85000 });
    }`;
    const live = await setup(source);
    expect(await live.advance(1)).toEqual([]);
    expect(live.gateway.requests).toEqual([]);
    expect(live.deps.deployments.eventsOfKind(live.id, "live_skipped")).toMatchObject([
      { intentId: "L", reason: "invalid_risk_stop" },
    ]);

    const paper = createDeploymentHarness();
    const deployment = await paper.start(`${count}\n${source}`, { capital: "1000" });
    await paper.advanceTo(afterClose(2));
    expect(paper.deps.deployments.eventsOfKind(deployment.id, "fill")).toEqual([]);
    expect(paper.deps.deployments.eventsOfKind(deployment.id, "skipped")).toMatchObject([
      { order: { orderId: "L", reason: "invalid_risk_stop" } },
    ]);
  });

  it("同 id 风险反手平仓后仍按本根的新止损挂保护", async () => {
    const live = await setup(`
      if (n === 1) strategy.entry("L", "long", { qty: 0.01, qty_type: "fixed" });
      if (n === 2) {
        strategy.entry("L", "short", { qty: 0.1, qty_type: "risk" });
        strategy.exit("stop", "L", { stop: 87000 });
      }
    `);
    live.gateway.outcome = filled;
    expect(await live.advance(1)).toEqual([]);
    live.live.accounts.position = "0.01";
    live.live.accounts.entryPrice = "85000";
    live.gateway.requests.length = 0;
    live.gateway.outcomes = [
      { ...filled, oid: 2, cloid: "close", avgPx: "84670" },
      { ...filled, oid: 3, cloid: "short", avgPx: "84670", filledSize: "0.00042" },
      protection,
    ];
    expect(await live.advance(2)).toEqual([]);
    expect(live.gateway.requests.map(({ request }) => request.action)).toMatchObject([
      { kind: "order", reduceOnly: true },
      { kind: "order", side: "sell", reduceOnly: false, size: "0.00042" },
      { kind: "position_tpsl", slTriggerPx: "87000" },
    ]);
  });

  it("IOC 确认开仓后同根挂 TP/SL 和追踪，记实际费用、oid，行情由 HL 盯价", async () => {
    const h = await setup(
      "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); strategy.exit('bracket', 'L', { stop: 80000, limit: 90000 }); strategy.exit('trail', 'L', { trail_offset: 1000 }); }",
    );
    h.gateway.outcomes = [filled, protection, { status: "resting", oid: 12, cloid: "trail" }];
    const funding = vi.spyOn(h.deps.archive, "funding");
    expect(await h.advance(1)).toEqual([]);
    expect(funding).not.toHaveBeenCalled();
    expect(h.gateway.requests.map(({ request }) => request.action.kind)).toEqual([
      "order",
      "position_tpsl",
      "trailing_stop",
    ]);
    expect(h.gateway.requests.map(({ request }) => request.key)).toEqual(
      [0, 1, 2].map((seq) => ({ barOpenTime: LAST_WARM_BAR + H4, seq })),
    );
    expect(h.snapshot().live?.ledger).toMatchObject({
      fees: "0.2",
      position: { size: "0.01", entryPrice: "85000" },
      orders: [
        { intentId: "bracket", role: "sl", oid: 10 },
        { intentId: "bracket", role: "tp", oid: 11 },
        { intentId: "trail", role: "trailing", oid: 12 },
      ],
    });
    expect(h.notices.map((notice) => notice.kind)).toEqual(["live_opened"]);
    expect(h.reports.at(-1)?.watches).toEqual([]);
    const before = JSON.stringify(h.snapshot());
    await h.runner.intrabar({
      watches: [{ deploymentId: h.id, from: LAST_WARM_BAR + 2 * H4 }],
      minutes: {},
    });
    expect(JSON.stringify(h.snapshot())).toBe(before);
    await h.advance(2);
    expect(h.gateway.requests).toHaveLength(3);
  });

  it.each(["filled", "partially_filled"] as const)(
    "%s 的实际量小于请求时按部分成交入账并推送，下一根 DSL 读实盘持仓",
    async (status) => {
      const h = await setup(
        "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); if (n === 2) { state.size = strategy.position_size; state.price = strategy.position_avg_price; }",
      );
      h.gateway.outcome = {
        status,
        cloid: "partial",
        oid: 2,
        filledSize: "0.004",
        avgPx: "85000",
        fee: "0.1",
      };
      await h.advance(1);
      expect(h.snapshot().live?.ledger.position?.size).toBe("0.004");
      expect(h.notices.map((notice) => notice.kind)).toEqual(["live_opened", "partial_fill"]);
      const partial = h.view().events.find((event) => event.kind === "partial_fill");
      expect(partial).toMatchObject({ requestedSize: "0.01", filledSize: "0.004" });
      const mark = h.view().deployment.lastClose;
      const equity = new BigNumber("1000")
        .minus("0.1")
        .plus(new BigNumber(mark).minus("85000").times("0.004"));
      expect(h.view().account.equity).toBe(equity.toFixed());
      await h.advance(2);
      expect(JSON.parse(h.snapshot().signal.state)).toMatchObject({ size: 0.004, price: 85000 });
      const intent = strategyPushIntent(
        "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        h.notices[1]!,
        afterClose(1),
      );
      expect(StrategyPushIntentSchema.parse(intent).notice).toBe("partial_fill");
      expect(JSON.stringify(intent)).not.toMatch(/85000|0\.004|filledSize/);
    },
  );

  it.each(["rejected", "denied"] as const)(
    "%s 后作废剩余开仓，已有仓位的离场声明仍挂",
    async (status) => {
      const h = await setup(
        "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); if (n === 2) { strategy.entry('S', 'short'); strategy.entry('another', 'short'); strategy.exit('protect', 'L', { stop: 80000 }); }",
      );
      h.gateway.outcome = filled;
      await h.advance(1);
      h.gateway.requests.length = 0;
      h.gateway.outcomes = [
        status === "rejected"
          ? { status, cloid: null, reason: "Insufficient margin" }
          : { status, reasons: ["policy"] },
        protection,
      ];
      await h.advance(2);
      expect(h.gateway.requests.map(({ request }) => request.action.kind)).toEqual([
        "order",
        "position_tpsl",
      ]);
      expect(h.gateway.requests[0]?.request.action).toMatchObject({ reduceOnly: true });
      expect(h.snapshot().live?.ledger.position).toMatchObject({ entryId: "L", size: "0.01" });
      expect(h.notices.map((notice) => notice.kind)).toContain("rejected_signal");
      expect(h.view().events.filter((event) => event.kind === "live_skipped")).toHaveLength(2);
    },
  );

  it("unknown 停止后续提交，记下那一笔并按结果不明暂停（SIGLA-2049）；之后的收盘不求值、不越过未知单", async () => {
    const h = await setup(
      "if (n === 1) { strategy.entry('L', 'long'); strategy.exit('stop', 'L', { stop: 80000 }); strategy.entry('S', 'short'); }",
    );
    h.gateway.outcome = { status: "unknown", cloid: "uncertain" };
    await h.advance(1);
    expect(h.gateway.requests).toHaveLength(1);
    expect(h.snapshot().live).toMatchObject({
      pending: null,
      unknownWrites: [{ cloid: "uncertain" }],
    });
    expect(h.view().events.some((event) => event.kind === "live_unknown")).toBe(true);
    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "unknown" });
    await h.advance(2);
    expect(h.gateway.requests).toHaveLength(1);
  });

  it("晚到多根只推进历史 state / 指标，只有最新一根下单；归档仍落后时不发陈旧单", async () => {
    const h = await setup(
      "if (n > 0) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    h.gateway.outcome = filled;
    await h.advance(4);
    expect(h.gateway.requests).toHaveLength(1);
    expect(h.gateway.requests[0]?.request.key.barOpenTime).toBe(LAST_WARM_BAR + 4 * H4);
    expect(JSON.parse(h.snapshot().signal.state).n).toBe(WARM_BARS + 4);
    expect(h.snapshot().live?.ledger.position?.entryTime).toBe(LAST_WARM_BAR + 5 * H4);
    const delayed = await setup("if (n > 0) strategy.entry('L', 'long');");
    delayed.at(afterClose(4));
    delayed.publish(afterClose(3), START);
    await delayed.runner.advance();
    expect(delayed.gateway.requests).toEqual([]);
    expect(JSON.parse(delayed.snapshot().signal.state).n).toBe(WARM_BARS + 3);
  });

  it("整点启动的 set_leverage 键不与首根订单撞键", async () => {
    const h = await setup(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
      LAST_WARM_BAR + H4,
    );
    h.gateway.outcome = filled;
    expect(await h.advance(1)).toEqual([]);
    expect(h.snapshot().live?.ledger.position?.size).toBe("0.01");
  });

  it("反手确认平仓后按实际盈亏和费用重算开仓权益覆盖", async () => {
    const h = await setup(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); if (n === 2) strategy.entry('S', 'short');",
    );
    h.gateway.outcome = filled;
    await h.advance(1);
    h.gateway.outcomes = [
      { status: "filled", oid: 2, cloid: "close", filledSize: "0.01", avgPx: "90000", fee: "0.1" },
      { status: "filled", oid: 3, cloid: "short", filledSize: "0.01", avgPx: "84670", fee: "0.1" },
      // 空仓位的保底价在开仓价之上，上限 90% 也算得出：开空后挂上保底止损（SIGLA-2270）
      { status: "applied" },
    ];
    expect(await h.advance(2)).toEqual([]);
    expect(h.gateway.requests[2]?.request.override.maxOrderNotionalUsd).toBe("1049.7");
    expect(h.gateway.requests[3]?.request.action).toMatchObject({
      kind: "position_tpsl",
      tpTriggerPx: null,
    });
    expect(h.snapshot().live?.ledger.position?.direction).toBe("short");
  });

  it("限价 resting 记 oid，换单先撤旧单；没有成交不补挂离场单", async () => {
    const h = await setup(
      "if (n > 0) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 + n }); strategy.exit('stop', 'L', { stop: 70000 }); }",
    );
    h.gateway.outcome = { status: "resting", oid: 7, cloid: "limit" };
    await h.advance(1);
    expect(h.gateway.requests).toHaveLength(1);
    expect(h.snapshot().live?.ledger.orders[0]).toMatchObject({
      oid: 7,
      intentId: "L",
      role: "entry",
    });
    h.gateway.outcomes = [{ status: "applied" }, { status: "resting", oid: 8, cloid: "new-limit" }];
    await h.advance(2);
    expect(h.gateway.requests.slice(1).map(({ request }) => request.action.kind)).toEqual([
      "cancel",
      "order",
    ]);
    expect(h.snapshot().live?.ledger.orders.map((order) => order.oid)).toEqual([8]);
    expect(h.snapshot().live?.ledger.position).toBeNull();
  });

  it("平仓部分成交不反向开仓，按部分数量结算 PnL / 费用；余仓继续保护", async () => {
    const h = await setup(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); if (n === 2) { strategy.entry('S', 'short'); strategy.exit('stop', 'L', { stop: 80000 }); }",
    );
    h.gateway.outcome = filled;
    await h.advance(1);
    h.gateway.outcomes = [
      {
        status: "partially_filled",
        oid: 3,
        cloid: "close",
        filledSize: "0.004",
        avgPx: "86000",
        fee: "0.1",
      },
      protection,
    ];
    await h.advance(2);
    expect(h.gateway.requests.map(({ request }) => request.action.kind)).toEqual([
      "order",
      "order",
      "position_tpsl",
    ]);
    expect(h.snapshot().live?.ledger).toMatchObject({
      realizedPnl: "4",
      fees: "0.3",
      position: { size: "0.006", entryHlFee: "0.12" },
    });
    expect(h.notices.map((notice) => notice.kind)).toContain("partial_fill");
  });

  it("提交后落盘失败时同根重放沿用原请求和键，账本只入账一次且脚本 state 不重跑", async () => {
    const h = await setup(
      "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); strategy.exit('stop', 'L', { stop: 80000 }); }",
    );
    h.gateway.outcomes = [filled, protection];
    const save = h.deps.deployments.save.bind(h.deps.deployments);
    let failed = false;
    vi.spyOn(h.deps.deployments, "save").mockImplementation((deployment, change, alongside) => {
      if (!failed && change.events.some((event) => event.kind === "live_write")) {
        failed = true;
        throw new Error("disk");
      }
      save(deployment, change, alongside);
    });
    expect(await h.advance(1)).toHaveLength(1);
    const first = JSON.stringify(h.gateway.requests[0]?.request);
    h.at(afterClose(1) + 30_000);
    expect(await h.runner.advance()).toEqual([]);
    expect(JSON.stringify(h.gateway.requests[1]?.request)).toBe(first);
    expect(h.snapshot().live?.ledger.fees).toBe("0.2");
    expect(h.view().events.filter((event) => event.kind === "fill")).toHaveLength(1);
    expect(JSON.parse(h.snapshot().signal.state).n).toBe(WARM_BARS + 1);
  });

  it("未完成计划跨根恢复时记 stale_pending_bar、按结果不明暂停（SIGLA-2049）；保留已挂保护单，之后各根也不发单", async () => {
    const h = await setup(
      "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); strategy.exit('stop', 'L', { stop: 80000 }); } if (n === 2) strategy.entry('S', 'short');",
    );
    h.gateway.outcomes = [filled, protection];
    await h.advance(1);
    const protectedOrders = h.snapshot().live!.ledger.orders;
    vi.spyOn(h.gateway, "submit").mockRejectedValueOnce(new Error("connection lost"));
    expect(await h.advance(2)).toHaveLength(1);
    const requests = h.gateway.requests.length;
    expect(await h.advance(4)).toEqual([]);
    expect(h.gateway.requests).toHaveLength(requests);
    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "unknown" });
    expect(h.snapshot().live).toMatchObject({ pending: null, unknownWrites: [{ cloid: null }] });
    expect(h.snapshot().live?.ledger.orders).toEqual(protectedOrders);
    expect(h.view().events.find((event) => event.kind === "stale_pending_bar")).toMatchObject({
      barOpenTime: LAST_WARM_BAR + 2 * H4,
    });
    await h.advance(5);
    expect(h.gateway.requests).toHaveLength(requests);
    expect(h.snapshot().live?.ledger.orders).toEqual(protectedOrders);
    expect(h.view().events.filter((event) => event.kind === "stale_pending_bar")).toHaveLength(1);
  });

  it("脚本出错作废本根，不调用模拟撮合；开关关闭与暂停时都不求值发单", async () => {
    const h = await setup("if (n > 0) throw new Error('bad');");
    const before = h.snapshot().signal.state;
    await h.advance(1);
    expect(h.gateway.requests).toEqual([]);
    expect(h.snapshot().signal.state).toBe(before);
    expect(h.view().events.map((event) => event.kind)).toContain("error");
    h.live.enabled = false;
    expect(nextDeploymentWake(h.deps)).toBeNull();
    const step = vi.spyOn(h.deps.sandbox, "step");
    await h.advance(2);
    expect(step).not.toHaveBeenCalled();
    h.live.enabled = true;
    h.deps.deployments.save(
      { ...h.view().deployment, status: "paused", pauseReason: "user" },
      { snapshot: h.snapshot(), events: [], equity: null },
    );
    await h.advance(3);
    expect(step).not.toHaveBeenCalled();
  });

  it("沙箱把实盘求值掐掉时只补行情序列，保留旧 state，既不撮合也不发单", async () => {
    const h = await setup("if (n === 1) strategy.entry('L', 'long');");
    const before = h.snapshot();
    vi.spyOn(h.deps.sandbox, "step").mockResolvedValueOnce({
      ok: false,
      error: { code: "cpu_limit_exceeded", message: "stopped", barTime: null, location: null },
    });
    expect(await h.advance(1)).toEqual([]);
    expect(h.snapshot().signal.state).toBe(before.signal.state);
    expect(h.snapshot().signal.bars).toHaveLength(before.signal.bars.length + 1);
    expect(h.snapshot().live?.ledger.position).toBeNull();
    expect(h.gateway.requests).toEqual([]);
    expect(h.view().events.find((event) => event.kind === "error")).toMatchObject({
      error: { code: "cpu_limit_exceeded", barTime: LAST_WARM_BAR + H4 },
    });
  });

  it("常规与部分成交可静音，拒单风险通知照常推送", async () => {
    const h = await setup(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); if (n === 2) strategy.close('L');",
    );
    await h.runner.mute(h.id, true);
    h.gateway.outcome = { ...filled, status: "partially_filled", filledSize: "0.004" };
    await h.advance(1);
    expect(h.notices).toEqual([]);
    h.gateway.outcome = { status: "denied", reasons: ["policy"] };
    await h.advance(2);
    expect(h.notices.map((notice) => notice.kind)).toEqual(["rejected_signal"]);
  });
});
