/**
 * RuntimeChaseBboSource × ChaseRunner：运行中的 Chase 每次重定价只能响应 HL 原生 `bbo` 帧。
 *
 * SIGLA-378 AC4 要求断言**实际交给 submitter 的下一腿 price**，而不是展示文本；
 * 此前 `ChaseRunnerProvider.test.tsx` 把整个 runtime mock 掉，这条从未被覆盖。
 *
 * 结构（AC1/AC4）：同一 runtime 上同时活着 `l2Book` seam 与 `bbo` seam，推一帧**分组**盘口
 * （grouping=100 的 2,400 / 2,500 桶）。`l2Book` 那条断言只是标定「这帧确实携带了会致命的
 * 分组价」——把 chase source 重新指回任何 `l2Book` 派生的 BBO，本文件立刻交出
 * `{ bid: 2400, ask: 2500 }` 并变红（已红测验证）。
 */
import type { InfoClient } from "@nktkas/hyperliquid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import {
  ChaseRunner,
  type ChaseClock,
  type ChasePlaceOrder,
} from "../../application/order/chase/ChaseRunner";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import { createPerpsRuntime } from "./perpsRuntime";
import { RuntimeChaseBboSource } from "./RuntimeChaseBboSource";

const ethMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

let frameCb: FrameRequestCallback | null = null;

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frameCb = cb;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    frameCb = null;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  frameCb = null;
});

function flushFrame(): void {
  const cb = frameCb;
  frameCb = null;
  cb?.(0);
}

function bboFrame(bid: string, ask: string, time: number): unknown {
  return {
    coin: "ETH",
    time,
    bbo: [
      { px: bid, sz: "1", n: 1 },
      { px: ask, sz: "1", n: 1 },
    ],
  };
}

/** grouping=100 下 ETH 的分组桶：官方 wire 真实 BBO 是 2451.9 / 2452.0。 */
function groupedL2Frame(time: number): unknown {
  return {
    coin: "ETH",
    time,
    levels: [[{ px: "2400.0", sz: "12", n: 30 }], [{ px: "2500.0", sz: "9", n: 21 }]],
  };
}

function manualClock(): ChaseClock & { tick(): Promise<void> } {
  let callback: (() => Promise<void>) | undefined;
  return {
    now: () => 1_787_000_100_000,
    every: (_intervalMs, next) => {
      callback = next;
      return () => {
        callback = undefined;
      };
    },
    tick: async () => callback?.(),
  };
}

function makeRuntime() {
  const subscriptionClient = new FakeSubscriptionClient();
  const runtime = createPerpsRuntime({
    // 种子请求恒失败：本用例只验 WS 帧的来源隔离，不引入 REST 首帧。
    infoClient: { l2Book: () => Promise.reject(new Error("no seed")) } as unknown as InfoClient,
    ...subscriptionClient.realtime(),
    network: "testnet",
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  });
  return { subscriptionClient, runtime };
}

describe("RuntimeChaseBboSource 驱动的 Chase 重定价", () => {
  it("分组盘口帧污染旧 l2Book seam，但交给 submitter 的下一腿 price 只跟真实 BBO", async () => {
    const { subscriptionClient, runtime } = makeRuntime();
    const submitted: ChasePlaceOrder<PerpMarket>[] = [];
    let nextOid = 100;
    const bbo = new RuntimeChaseBboSource(runtime.bbo);
    const clock = manualClock();
    const runner = new ChaseRunner<PerpMarket>({
      bbo,
      clock,
      submitter: {
        submit: (vars) => {
          submitted.push(vars);
          nextOid += 1;
          return Promise.resolve({ status: "accepted" as const, cloid: vars.cloid, oid: nextOid });
        },
      },
      canceler: { cancelAndWaitForTerminal: () => Promise.resolve({ remainingSize: "0.25" }) },
    });

    // 旧 seam（默认精度 l2Book）与新 seam（bbo）同时活着。
    const releaseL2 = runtime.l2.retain("ETH");
    const releaseDisplay = bbo.retain(ethMarket);
    await vi.waitFor(() =>
      expect(subscriptionClient.activeKeys().sort()).toEqual(["bbo:ETH", "l2Book:ETH"]),
    );

    subscriptionClient.push("bbo", { coin: "ETH" }, bboFrame("2451.9", "2452.0", 1));
    flushFrame();
    await runner.start({
      market: ethMarket,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    releaseDisplay();
    const firstLegPrice = submitted[0]?.price;
    expect(firstLegPrice).toBe("2451.9");

    // 分组帧（grouping=100 的 2,400 桶）到达同 coin 的 l2Book channel。
    subscriptionClient.push("l2Book", { coin: "ETH" }, groupedL2Frame(2));
    flushFrame();
    // 标定这帧的杀伤力：任何从 `l2Book` 派生 BBO 的 chase source 都会读到这个分组桶。
    expect(runtime.l2.storeFor("ETH").getState().snapshot?.bids[0]?.px).toBe("2400.0");

    await clock.tick();
    expect(submitted).toHaveLength(1); // 分组帧不构成重定价理由

    // 真实 BBO 上移，才应该重定价——且新腿价来自 bbo，不是 2,400/2,500 分组行。
    subscriptionClient.push("bbo", { coin: "ETH" }, bboFrame("2452.7", "2452.8", 3));
    flushFrame();
    await clock.tick();
    expect(submitted).toHaveLength(2);
    expect(submitted[1]?.price).toBe("2452.7");

    releaseL2();
    const restingLeg = runner.active()[0]?.currentLeg;
    runner.stopAll();
    expect(runner.sessionsSnapshot()[0]?.currentLeg).toBe(restingLeg);
    await vi.waitFor(() => expect(subscriptionClient.activeKeys()).toEqual([]));
    await clock.tick();
    expect(submitted).toHaveLength(2);
    runner.destroy();
  });

  it("无 bbo 帧时交出 undefined，不从分组盘口回退", () => {
    const { subscriptionClient, runtime } = makeRuntime();
    const source = new RuntimeChaseBboSource(runtime.bbo);
    const releaseL2 = runtime.l2.retain("ETH");

    subscriptionClient.push("l2Book", { coin: "ETH" }, groupedL2Frame(1));
    flushFrame();

    expect(source.read(ethMarket)).toBeUndefined();

    releaseL2();
  });
});
