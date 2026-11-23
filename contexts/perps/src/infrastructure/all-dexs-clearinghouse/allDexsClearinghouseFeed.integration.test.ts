/**
 * allDexsClearinghouseFeed 按 DEX 的 HTTP 兜底（ADR-0324 决定 3，SIG-65）。
 *
 * 配**真** HyperliquidTransport（按 channel 计时：5s 周期 ⇒ 12s 无帧转 stale）+ FakeSubscriptionClient
 * 灌 `allDexsClearinghouseState` 帧；HTTP 端是可控的 `loadDex` 假实现，记录每次按哪个 DEX 发了 info。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HyperliquidTransport, type Address } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import { PerpsSubscriptionRepository } from "../PerpsSubscriptionRepository";
import {
  createAllDexsClearinghouseFeed,
  dexFreshnessOf,
  type AllDexsClearinghouseFeedState,
} from "./allDexsClearinghouseFeed";
import type { SdkPerpDexState } from "./perDexFallback";

const ADDR = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;
/** transport 判 stale 的阈值：ceil(2.4 × 5000)。 */
const STALE_AFTER_MS = 12_000;

/** 一个 DEX 的 clearinghouse wire；`coins` 非空即有仓。 */
function dexState(
  accountValue: string,
  coins: ReadonlyArray<string> = [],
  upnl = "1",
): SdkPerpDexState {
  return {
    marginSummary: {
      accountValue,
      totalNtlPos: "0",
      totalMarginUsed: "0",
      totalRawUsd: accountValue,
    },
    crossMarginSummary: {
      accountValue,
      totalNtlPos: "0",
      totalMarginUsed: "0",
      totalRawUsd: accountValue,
    },
    crossMaintenanceMarginUsed: "0",
    withdrawable: accountValue,
    assetPositions: coins.map((coin) => ({
      type: "oneWay",
      position: {
        coin,
        szi: "1",
        entryPx: "100",
        positionValue: "100",
        leverage: { type: "cross", value: 5 },
        marginUsed: "20",
        unrealizedPnl: upnl,
        returnOnEquity: "0.05",
        liquidationPx: null,
        maxLeverage: 20,
        cumFunding: { allTime: "0", sinceOpen: "0", sinceChange: "0" },
      },
    })),
    time: 0,
  } as unknown as SdkPerpDexState;
}

function setup() {
  const transport = new HyperliquidTransport();
  const fake = new FakeSubscriptionClient();
  const sub = new PerpsSubscriptionRepository(transport, fake.client);
  const remote = new Map<string, SdkPerpDexState | Error>();
  const loadDex = vi.fn(async (_address: Address, dex: string) => {
    const value = remote.get(dex) ?? dexState("0");
    if (value instanceof Error) throw value;
    return value;
  });
  const feed = createAllDexsClearinghouseFeed({
    subscribe: (address, push, onError) =>
      sub.subscribeAllDexsClearinghouseState(address, push, onError),
    freshness: (address) => sub.allDexsClearinghouseStateFreshness(address),
    loadDex,
  });
  const pushFrame = (states: ReadonlyArray<readonly [string, SdkPerpDexState]>) =>
    fake.push(
      "allDexsClearinghouseState",
      { user: ADDR },
      { user: ADDR, clearinghouseStates: states },
    );
  const state = () => feed.receivedFor(ADDR).getState();
  /** 最近一轮兜底查过的 DEX（按调用序）。 */
  const polledSince = (from: number) => loadDex.mock.calls.slice(from).map(([, dex]) => dex);
  return { feed, loadDex, remote, pushFrame, state, polledSince };
}

/** 订上并让 WS 首帧落地（冷启动首拉的 HTTP 被 WS 接管后丢弃）。 */
async function retainWithFrame(
  ctx: ReturnType<typeof setup>,
  states: ReadonlyArray<readonly [string, SdkPerpDexState]>,
) {
  const release = ctx.feed.retain(ADDR, { display: false });
  await vi.advanceTimersByTimeAsync(0);
  ctx.pushFrame(states);
  await vi.advanceTimersByTimeAsync(0);
  return release;
}

/** 某 DEX 首个持仓的 wire uPnL（风险切片原样带出）。 */
function riskPnl(state: AllDexsClearinghouseFeedState, dex: string): string | undefined {
  return state.risk?.find((slice) => slice.dex === dex)?.positions[0]?.unrealizedPnl.toString();
}

/** WS 停推直到 transport 判 stale（每推一帧都在帧后重新计时）。 */
async function silenceUntilStale() {
  await vi.advanceTimersByTimeAsync(STALE_AFTER_MS + 1);
}

describe("allDexsClearinghouseFeed 按 DEX HTTP 兜底", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("WS 停推 12s 后只对主 DEX + 有仓 / 有资金的 DEX 发 info，空账户 DEX 不查", async () => {
    const ctx = setup();
    const frame = [
      ["", dexState("100", ["BTC"])],
      ["xyz", dexState("50", ["xyz:NVDA"])],
      ["idle", dexState("0")],
      ["parked", dexState("30")],
    ] as const;
    for (const [dex, state] of frame) ctx.remote.set(dex, state);
    await retainWithFrame(ctx, frame);
    expect(ctx.state().freshness).toBe("fresh");
    const before = ctx.loadDex.mock.calls.length;

    // 停推不到 12s：仍 fresh，不发 info。
    await vi.advanceTimersByTimeAsync(STALE_AFTER_MS - 1);
    expect(ctx.polledSince(before)).toEqual([]);

    await vi.advanceTimersByTimeAsync(2);
    expect(ctx.state().freshness).toBe("stale");
    expect(ctx.polledSince(before)).toEqual(["", "xyz", "parked"]);
    expect(dexFreshnessOf(ctx.state(), "xyz")).toBe("fresh");
    expect(dexFreshnessOf(ctx.state(), "idle")).toBe("stale");

    // 5s 一轮，DEX 集合不变。
    const round2 = ctx.loadDex.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ctx.polledSince(round2)).toEqual(["", "xyz", "parked"]);
  });

  it("HTTP 结果按 DEX 并进上一帧：有仓 DEX 的 PnL 随兜底更新，未查的 DEX 切片原样沿用", async () => {
    const ctx = setup();
    const idle = dexState("0");
    await retainWithFrame(ctx, [
      ["", dexState("100", ["BTC"], "1")],
      ["xyz", dexState("50", ["xyz:NVDA"], "2")],
      ["idle", idle],
    ]);
    const idleRisk = ctx.state().risk?.find((slice) => slice.dex === "idle");

    ctx.remote.set("", dexState("100", ["BTC"], "1"));
    ctx.remote.set("xyz", dexState("50", ["xyz:NVDA"], "7.5"));
    await silenceUntilStale();

    expect(riskPnl(ctx.state(), "xyz")).toBe("7.5");
    expect(ctx.state().risk?.map((slice) => slice.dex)).toEqual(["", "xyz", "idle"]);
    expect(ctx.state().risk?.find((slice) => slice.dex === "idle")).toBe(idleRisk);
  });

  it("超过 10 个活跃 DEX 截断：主 DEX + 9 个（有仓优先），其余标 lost", async () => {
    const ctx = setup();
    const funded = Array.from({ length: 5 }, (_, i) => [`f${i}`, dexState("10")] as const);
    const withPositions = Array.from(
      { length: 8 },
      (_, i) => [`p${i}`, dexState("10", [`p${i}:X`])] as const,
    );
    // 只有资金的 DEX 排在帧前面：截断时仍是有仓的先进。
    await retainWithFrame(ctx, [["", dexState("100")], ...funded, ...withPositions]);
    const before = ctx.loadDex.mock.calls.length;

    await silenceUntilStale();

    const polled = ctx.polledSince(before);
    expect(polled).toHaveLength(10);
    expect(polled).toEqual(["", ...withPositions.map(([dex]) => dex), "f0"]);
    for (const dex of ["f1", "f2", "f3", "f4"]) {
      expect(dexFreshnessOf(ctx.state(), dex)).toBe("lost");
    }
  });

  it("WS 恢复后停轮询，按 DEX 的新鲜度表随全量帧清掉", async () => {
    const ctx = setup();
    const frame = [
      ["", dexState("100", ["BTC"])],
      ["xyz", dexState("50", ["xyz:NVDA"])],
    ] as const;
    await retainWithFrame(ctx, frame);
    await silenceUntilStale();
    expect(ctx.state().freshnessByDex).toBeDefined();

    ctx.pushFrame(frame);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.state().freshness).toBe("fresh");
    expect(ctx.state().freshnessByDex).toBeUndefined();

    const after = ctx.loadDex.mock.calls.length;
    // 恢复推送期间（每 5s 一帧）不再发任何 info。
    for (let i = 0; i < 4; i += 1) {
      await vi.advanceTimersByTimeAsync(5_000);
      ctx.pushFrame(frame);
    }
    expect(ctx.polledSince(after)).toEqual([]);
  });

  it("单 DEX 失败只让该 DEX lost，其余 DEX 照常落地", async () => {
    const ctx = setup();
    await retainWithFrame(ctx, [
      ["", dexState("100", ["BTC"], "1")],
      ["xyz", dexState("50", ["xyz:NVDA"], "2")],
      ["abc", dexState("40", ["abc:Y"], "3")],
    ]);
    const xyzBefore = ctx.state().positions?.find((slice) => slice.dex === "xyz");

    ctx.remote.set("", dexState("100", ["BTC"], "9"));
    ctx.remote.set("xyz", new Error("429 Too Many Requests"));
    ctx.remote.set("abc", dexState("40", ["abc:Y"], "4"));
    await silenceUntilStale();

    const s = ctx.state();
    expect(dexFreshnessOf(s, "xyz")).toBe("lost");
    expect(dexFreshnessOf(s, "")).toBe("fresh");
    expect(dexFreshnessOf(s, "abc")).toBe("fresh");
    expect(s.isError).toBe(false);
    // 失败的 DEX 保留最后一帧的切片（壳按 lost 渲染），成功的换成 HTTP 值。
    expect(s.positions?.find((slice) => slice.dex === "xyz")).toBe(xyzBefore);
    expect(riskPnl(s, "")).toBe("9");
    expect(riskPnl(s, "abc")).toBe("4");
  });

  it("兜底整轮全部失败达判错阈值：所有 DEX 转 lost，不挂着上一轮的 fresh", async () => {
    const ctx = setup();
    const frame = [
      ["", dexState("100", ["BTC"])],
      ["xyz", dexState("50", ["xyz:NVDA"])],
    ] as const;
    for (const [dex, state] of frame) ctx.remote.set(dex, state);
    await retainWithFrame(ctx, frame);
    await silenceUntilStale();
    expect(dexFreshnessOf(ctx.state(), "xyz")).toBe("fresh");

    ctx.remote.set("", new Error("network down"));
    ctx.remote.set("xyz", new Error("network down"));
    // 5s 后首次全失败，再经 1s + 2s 退避共 3 次 ⇒ 判错。
    await vi.advanceTimersByTimeAsync(5_000 + 1_000 + 2_000 + 1);

    expect(ctx.state().isError).toBe(true);
    expect(dexFreshnessOf(ctx.state(), "")).toBe("lost");
    expect(dexFreshnessOf(ctx.state(), "xyz")).toBe("lost");
  });

  it("冷启动无帧：只查主 DEX，其余 DEX 一律 lost", async () => {
    const ctx = setup();
    ctx.remote.set("", dexState("100", ["BTC"]));
    ctx.feed.retain(ADDR, { display: false });
    await vi.advanceTimersByTimeAsync(0);

    expect(ctx.polledSince(0)).toEqual([""]);
    const s = ctx.state();
    expect(s.risk?.map((slice) => slice.dex)).toEqual([""]);
    expect(s.positions?.map((slice) => slice.dex)).toEqual([""]);
    expect(dexFreshnessOf(s, "")).toBe("fresh");
    expect(dexFreshnessOf(s, "xyz")).toBe("lost");
  });

  it("持仓在兜底期间平掉：该 DEX 的持仓切片随 HTTP 结果移除", async () => {
    const ctx = setup();
    await retainWithFrame(ctx, [
      ["", dexState("100", ["BTC"])],
      ["xyz", dexState("50", ["xyz:NVDA"])],
    ]);
    ctx.remote.set("", dexState("100", ["BTC"]));
    ctx.remote.set("xyz", dexState("50"));
    await silenceUntilStale();

    expect(ctx.state().positions?.map((slice) => slice.dex)).toEqual([""]);
  });
});
