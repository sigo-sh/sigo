// 条件检查（SIGLA-1661）× 主缝：真 domain + application + 三道 `/server` 门的 repository + SDK InfoClient + 真 schema
//（node:sqlite），替身只换出站 fetch（mainnet 预录响应，可按 type 覆盖 / 注入 429）与派活出口。断言外部可观察的结果：
// 读了几次 HL、Run 发没发与它的 hits、条件状态、`last_error` / 退避 / 「检查暂时不可用」。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ConditionCheckService,
  RunRejectedError,
  toRoutineView,
  type CheckTickContext,
  type CheckTickOutcome,
  type Condition,
  type ConditionTrigger,
} from "@sigla/routines/server";
import { createInfoClientOver, NetworkConfig, type Address } from "@sigla/shared-kernel/server";
import { createHyperliquidReaders } from "@sigla/trade-execution/server";
import {
  FAKE_HL_NOW,
  FAKE_HL_USER,
  handleFakeHyperliquidRequest,
  RECORDED_HL_INFO,
} from "@sigla/trade-execution/testing";

import { seedBot, setup } from "../../../tests/testing/ownerStoresHarness";
import {
  createConnectorConditionReader,
  createMarketConditionReader,
  createRoutineHost,
} from "../routineHost";

const MIN = 60_000;
const START = new Date(FAKE_HL_NOW - (FAKE_HL_NOW % MIN)).toISOString();

let infoTypes: string[];
/** 按 `/info` type 覆盖预录响应；值为数字 = 回该 HTTP 状态（429 / 500）。 */
let overrides: Record<string, unknown>;

beforeEach(() => {
  infoTypes = [];
  overrides = {};
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    const body = (await request.clone().json()) as { type: string };
    if (body.type in overrides) {
      infoTypes.push(body.type);
      const override = overrides[body.type];
      if (typeof override === "number") return new Response("err", { status: override });
      return new Response(JSON.stringify(override), {
        headers: { "content-type": "application/json" },
      });
    }
    const response = await handleFakeHyperliquidRequest(request, (type) => infoTypes.push(type));
    return response ?? new Response("unexpected host", { status: 599 });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function readers() {
  const network = new NetworkConfig(null);
  network.lockNetwork("mainnet");
  return createMarketConditionReader(
    createHyperliquidReaders(createInfoClientOver(network, (inner) => inner)),
  );
}

function harness() {
  const db = setup(START);
  let clock = new Date(START);
  const armed = new Map<number, string>();
  let runSeq = 0;
  const service = new ConditionCheckService({
    db: db.repos,
    host: createRoutineHost(db.repos),
    connectors: createConnectorConditionReader(db.repos),
    ticks: {
      arm: (intervalMin, at) => {
        armed.set(intervalMin, at);
        return Promise.resolve();
      },
      disarm: (intervalMin) => {
        armed.delete(intervalMin);
        return Promise.resolve();
      },
    },
    now: () => clock,
    newRunId: () => `run-${String((runSeq += 1))}`,
    ownerId: () => "user-1",
  });
  const submitted: { routineId: string; runId: string; hits: unknown }[] = [];
  const context: CheckTickContext = {
    activation: () => Promise.resolve({ modelAccess: "ok", ownerStatus: "active", access: "ok" }),
    readers,
    owner: () => FAKE_HL_USER as Address,
    submit: (routine, runId, hits) => {
      submitted.push({ routineId: routine.routineId, runId, hits });
      return Promise.resolve();
    },
    // 本文件只测 HL 条件；connector 条件的检查在 apps/bot calendarCondition.integration.test.ts
    connectors: () => Promise.reject(new Error("no connector conditions in this suite")),
  };
  const advance = (ms: number) => {
    clock = new Date(clock.getTime() + ms);
    db.advance(ms);
  };
  const bot = seedBot(db.repos);
  const addRoutine = (conditions: Condition[], intervalMin: ConditionTrigger["intervalMin"] = 5) =>
    db.repos.routines.create({
      botId: bot.botId,
      name: "watch",
      task: "explain",
      trigger: { type: "condition", v: 1, intervalMin, conditions },
      modelSlot: "check",
      enabled: true,
      nextFireAt: null,
    });
  return { ...db, service, armed, submitted, context, advance, addRoutine };
}

const checked = (outcome: CheckTickOutcome) =>
  outcome.kind === "checked" ? outcome.routines.map((routine) => routine.kind) : outcome.kind;

/** 1m K 线（wire 形状），开盘时刻相对 `base`。 */
function minuteCandles(
  base: number,
  rows: [offsetMin: number, high: string, low: string, close: string][],
) {
  return rows.map(([offset, h, l, c]) => ({
    t: base + offset * MIN,
    T: base + (offset + 1) * MIN - 1,
    s: "BTC",
    i: "1m",
    o: c,
    c,
    h,
    l,
    v: "1.0",
    n: 10,
  }));
}

describe("节拍与去重读取", () => {
  it("3 条 Routine 共 5 条条件只打 1 次 clearinghouseState、1 次 metaAndAssetCtxs", async () => {
    const h = harness();
    h.addRoutine([
      { kind: "liquidation_distance", v: 1, target: { scope: "held" }, thresholdPct: "10" },
      { kind: "margin_ratio", v: 1, threshold: "0.8" },
    ]);
    h.addRoutine([{ kind: "position_change", v: 1, target: { scope: "all" } }]);
    h.addRoutine([
      {
        kind: "funding_rate",
        v: 1,
        target: { scope: "held" },
        side: "adverse",
        hourlyRatePct: "0.01",
      },
      {
        kind: "liquidation_distance",
        v: 1,
        target: { scope: "coin", coin: "BTC" },
        thresholdPct: "5",
      },
    ]);

    const outcome = await h.service.tick(5, h.context);

    expect(checked(outcome)).toEqual(["miss", "miss", "miss"]);
    expect(infoTypes.filter((type) => type === "clearinghouseState")).toHaveLength(1);
    expect(infoTypes.filter((type) => type === "metaAndAssetCtxs")).toHaveLength(1);
  });

  it("每档一个节拍：syncTicks 只挂有开着的条件 Routine 的档，节拍时刻按 user_id 错开且恒在此刻之后", async () => {
    const h = harness();
    await h.service.syncTicks();
    expect(h.armed.size).toBe(0);
    h.addRoutine([{ kind: "margin_ratio", v: 1, threshold: "0.8" }], 15);
    const off = h.addRoutine([{ kind: "margin_ratio", v: 1, threshold: "0.8" }], 60);
    h.repos.routines.setEnabled(off.routineId, false);
    await h.service.syncTicks();
    expect([...h.armed.keys()]).toEqual([15]);
    const at = Date.parse(h.armed.get(15)!);
    expect(at).toBeGreaterThan(Date.parse(START));
    expect(at - Date.parse(START)).toBeLessThanOrEqual(15 * MIN);

    // 到点：先排下一拍；档里没 Routine 了就撤
    h.advance(at - Date.parse(START));
    await h.service.tick(15, h.context);
    expect(Date.parse(h.armed.get(15)!)).toBe(at + 15 * MIN);
    h.repos.routines.setEnabled(h.repos.routines.list()[0]!.routineId, false);
    expect(await h.service.tick(15, h.context)).toEqual({ kind: "idle" });
    expect(h.armed.has(15)).toBe(false);
  });

  it("不生效（凭证 / 所有者 / 暂停）：照排下一拍、整拍跳过、不读 HL", async () => {
    const h = harness();
    h.addRoutine([{ kind: "margin_ratio", v: 1, threshold: "0.8" }]);
    const outcome = await h.service.tick(5, {
      ...h.context,
      activation: () =>
        Promise.resolve({ modelAccess: "credential", ownerStatus: "active", access: "ok" }),
    });
    expect(outcome).toEqual({ kind: "skipped", blocker: "credential" });
    expect(infoTypes).toEqual([]);
    expect(h.armed.has(5)).toBe(true);
  });
});

describe("命中与待命", () => {
  it("首拍只定基线；第二拍成立的条件合进同一个 Run 的 hits；第三拍持续成立不再发 Run；强平距离与 manual 保证金率与 App 夹具逐字对账", async () => {
    const h = harness();
    const routine = h.addRoutine([
      { kind: "margin_ratio", v: 1, threshold: "0.8" },
      // BTC mark 81726 / liq 73553.4 → 强平距离 10%（LiquidationCalculator 夹具）
      { kind: "liquidation_distance", v: 1, target: { scope: "held" }, thresholdPct: "10" },
      // manual 账户保证金率 = cross mm 4.5 ÷ cross 净值 90 = 0.05（AccountModeSummary 夹具）
      { kind: "margin_ratio", v: 1, threshold: "0.05" },
    ]);

    expect(checked(await h.service.tick(5, h.context))).toEqual(["miss"]);
    expect(h.submitted).toEqual([]);

    h.advance(5 * MIN);
    const checkedAt = new Date(Date.parse(START) + 5 * MIN).toISOString();
    expect(checked(await h.service.tick(5, h.context))).toEqual(["hit"]);
    expect(h.submitted).toEqual([
      {
        routineId: routine.routineId,
        runId: "run-1",
        hits: [
          {
            conditionIndex: 1,
            kind: "liquidation_distance",
            coin: "BTC",
            observed: "10.0000",
            threshold: "10",
            checkedAt,
            dataTime: checkedAt,
          },
          {
            conditionIndex: 2,
            kind: "margin_ratio",
            coin: null,
            observed: "0.0500",
            threshold: "0.05",
            checkedAt,
            dataTime: checkedAt,
          },
        ],
      },
    ]);
    expect(h.repos.conditionStates.listByRoutine(routine.routineId).map((s) => s.armed)).toEqual([
      true,
      false,
      false,
    ]);

    h.advance(5 * MIN);
    expect(checked(await h.service.tick(5, h.context))).toEqual(["miss"]);
    expect(h.submitted).toHaveLength(1);
  });

  it("保证金率与 App 账户卡同口径：portfolio margin 取 portfolioMarginRatio（不是 cross 比率）", async () => {
    const h = harness();
    overrides["userAbstraction"] = "portfolioMargin";
    overrides["spotClearinghouseState"] = {
      ...(RECORDED_HL_INFO["spotClearinghouseState"] as object),
      portfolioMarginRatio: "0.8125",
      tokenToPortfolioBorrowRatio: [],
    };
    h.addRoutine([{ kind: "margin_ratio", v: 1, threshold: "0.8" }]);
    await h.service.tick(5, h.context);
    h.advance(5 * MIN);
    await h.service.tick(5, h.context);
    expect(h.submitted[0]?.hits).toMatchObject([{ kind: "margin_ratio", observed: "0.8125" }]);
  });

  it("价格穿越读上次检查以来的 1m K 线：插针后回落仍命中，一次 candleSnapshot 覆盖同币的多条条件", async () => {
    const h = harness();
    const base = Date.parse(START);
    h.addRoutine([{ kind: "price_cross", v: 1, coin: "BTC", direction: "above", price: "82000" }]);
    h.addRoutine([{ kind: "price_cross", v: 1, coin: "BTC", direction: "below", price: "80000" }]);
    overrides["candleSnapshot"] = minuteCandles(base, [[-1, "81800", "81700", "81750"]]);
    await h.service.tick(5, h.context); // 基线

    h.advance(5 * MIN);
    infoTypes = [];
    overrides["candleSnapshot"] = minuteCandles(base, [
      [1, "81800", "81700", "81750"],
      [2, "82010.5", "81700", "81720"], // 插针
      [4, "81760", "81690", "81700"], // 回落
    ]);
    expect(checked(await h.service.tick(5, h.context))).toEqual(["hit", "miss"]);
    expect(infoTypes).toEqual(["candleSnapshot"]);
    expect(h.submitted[0]?.hits).toMatchObject([
      { kind: "price_cross", coin: "BTC", observed: "82010.5", threshold: "82000" },
    ]);
  });
});

describe("检查失败", () => {
  it("429 → 不产生 Run、写 rate_limited、指数退避不补跑；连续 3 次提示「检查暂时不可用」，恢复后清掉", async () => {
    const h = harness();
    const routine = h.addRoutine([{ kind: "margin_ratio", v: 1, threshold: "0.8" }]);
    const view = () => toRoutineView(h.repos.routines.get(routine.routineId)!, null, null, null);
    overrides["clearinghouseState"] = 429;

    expect(checked(await h.service.tick(5, h.context))).toEqual(["failed"]);
    expect(view()).toMatchObject({ lastError: "rate_limited", checkUnavailable: false });

    // 失败 1 次 → 等 10 min：下一拍（5 min 后）跳过、不读
    h.advance(5 * MIN);
    infoTypes = [];
    expect(checked(await h.service.tick(5, h.context))).toEqual(["backoff"]);
    expect(infoTypes).toEqual([]);

    h.advance(5 * MIN);
    overrides["clearinghouseState"] = 500;
    expect(checked(await h.service.tick(5, h.context))).toEqual(["failed"]);
    expect(view()).toMatchObject({ lastError: "upstream_error", checkUnavailable: false });

    h.advance(20 * MIN); // 失败 2 次 → 等 20 min
    expect(checked(await h.service.tick(5, h.context))).toEqual(["failed"]);
    expect(view()).toMatchObject({ checkUnavailable: true });
    expect(h.submitted).toEqual([]);

    delete overrides["clearinghouseState"];
    h.advance(40 * MIN);
    expect(checked(await h.service.tick(5, h.context))).toEqual(["miss"]);
    expect(view()).toMatchObject({ lastError: null, checkUnavailable: false });
  });

  it("失败只影响用到该数据源的 Routine：K 线挂了，只读账户的照常检查", async () => {
    const h = harness();
    h.addRoutine([{ kind: "price_cross", v: 1, coin: "BTC", direction: "above", price: "90000" }]);
    h.addRoutine([{ kind: "margin_ratio", v: 1, threshold: "0.8" }]);
    overrides["candleSnapshot"] = 429;
    expect(checked(await h.service.tick(5, h.context))).toEqual(["failed", "miss"]);
  });

  it("派活时凭证没了：不落条件状态（修好后照报）", async () => {
    const h = harness();
    const routine = h.addRoutine([{ kind: "margin_ratio", v: 1, threshold: "0.05" }]);
    await h.service.tick(5, h.context);
    h.advance(5 * MIN);
    const outcome = await h.service.tick(5, {
      ...h.context,
      submit: () => Promise.reject(new RunRejectedError("invalid_key")),
    });
    expect(checked(outcome)).toEqual(["discarded"]);
    expect(h.repos.conditionStates.listByRoutine(routine.routineId)[0]?.armed).toBe(true);
  });
});
