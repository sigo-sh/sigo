// @vitest-environment jsdom
/**
 * spot 账户流在 SDK 丢弃已确认订阅后的自愈（SIGLA-1441）。
 *
 * 现场：同一 socket 上盘口照推，`spotState` 却永久静默、推送流恒不新鲜、HTTP 兜底一直轮询。
 * 实测根因：重连后 SDK 重订 `spotState` 未在 10s 内 ack（用户维 channel 的 ack 整批慢于行情 channel），
 * SDK 移除 listener 并只经 `options.onError` 通知——此前没人接这条信号，订阅成了僵尸。
 *
 * 真 transport + 真 channel 解码 + 真 feed，替身只在 SDK 层（`FakeSubscriptionClient`）。
 */
import { WebSocketRequestError, type InfoClient } from "@nktkas/hyperliquid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { createSpotRuntime } from "./spotRuntime";

const USER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;

function spotStateFrame(total: string) {
  return {
    user: USER,
    spotState: { balances: [{ coin: "USDC", token: 0, total, hold: "0", entryNtl: "0" }] },
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("spot 账户流：SDK 丢弃已确认订阅（SIGLA-1441）", () => {
  it("🔴 丢失当场判 stale 切 HTTP 兜底，退避重订后 WS 帧回来即恢复 fresh", async () => {
    const sdk = new FakeSubscriptionClient();
    const spotClearinghouseState = vi.fn(() =>
      Promise.resolve({
        balances: [{ coin: "USDC", token: 0, total: "1", hold: "0", entryNtl: "0" }],
      }),
    );
    const runtime = createSpotRuntime({
      infoClient: { spotClearinghouseState } as unknown as InfoClient,
      ...sdk.realtime(),
      network: "testnet",
      orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
      isOnline: () => true,
    });
    const received = runtime.accountFeed.receivedFor(USER);
    const release = runtime.accountFeed.retain(USER);
    await settle();
    expect(sdk.opened).toEqual([`spotState:${USER}`]);

    sdk.push("spotState", { user: USER }, spotStateFrame("10"));
    expect(received.getState().freshness).toBe("fresh");
    const loadsBeforeLoss = spotClearinghouseState.mock.calls.length;

    // 重连后重订超时：SDK 摘掉 listener，只报一次错。
    sdk.failConfirmed(
      "spotState",
      { user: USER },
      new WebSocketRequestError("Request timed out after 10000 ms", { request: {} }),
    );
    await settle();
    // 不等 12s 超时：transport 当场把 spotState 判 stale（ADR-0324），原语据此拉 HTTP。
    expect(received.getState().freshness).toBe("stale");
    expect(spotClearinghouseState.mock.calls.length).toBe(loadsBeforeLoss + 1);

    // transport 退避 1s 重订同一 channel。
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sdk.opened).toEqual([`spotState:${USER}`, `spotState:${USER}`]);

    sdk.push("spotState", { user: USER }, spotStateFrame("12"));
    expect(received.getState().freshness).toBe("fresh");
    expect(received.getState().account?.balances[0]?.total.toFixed()).toBe("12");

    release();
  });
});
