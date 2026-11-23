/**
 * OutcomeSubscriptionRepository 集成测（ADR-0051）：配**真** HyperliquidTransport +
 * FakeSubscriptionClient 灌帧 → repo 真解码 → domain 终态。跨 context 复用 shared-kernel
 * 的集成层原语（与 perps/spot 同一 FakeSubscriptionClient）。
 *
 * 覆盖 outcome 特有语义：
 * - openOrders channel 全品类共存 → 按 `classifyMarket === "outcome"` 过滤（`#`/`+` 前缀），
 *   spot（"/"）与 perp（裸名）单被丢弃；side B→buy 归一化。
 * - l2Book 串台帧按 coin 丢弃。
 *
 * fixture shape 以 HL 官方文档为准（协议回归基线）。
 */
import { describe, expect, it } from "vitest";

import { HyperliquidTransport } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import {
  OutcomeSubscriptionRepository,
  type L2BookSnapshot,
  type OutcomeOpenOrder,
} from "./OutcomeSubscriptionRepository";

const ADDR = "0x7fea6971eb1663623690edbb779a05dd9440d824" as never;

function makeHarness() {
  const transport = new HyperliquidTransport();
  const fake = new FakeSubscriptionClient();
  const repo = new OutcomeSubscriptionRepository(transport, fake.client);
  return { transport, repo, fake };
}

describe("subscribeOpenOrders：全品类 channel 筛 outcome", () => {
  it("混含 spot/perp 单时只留 outcome（'#' 前缀判据）；side B→buy 归一化", () => {
    const { repo, fake } = makeHarness();
    const got: ReadonlyArray<OutcomeOpenOrder>[] = [];
    repo.subscribeOpenOrders(ADDR, (o) => got.push(o));

    fake.push(
      "openOrders",
      { user: ADDR },
      {
        orders: [
          {
            oid: 1,
            coin: "#5", // outcome → 保留
            side: "B",
            limitPx: "0.4",
            sz: "10",
            origSz: "10",
            timestamp: 1,
            orderType: "Limit",
          },
          {
            oid: 2,
            coin: "HYPE/USDC", // spot → 丢弃
            side: "A",
            limitPx: "20",
            sz: "3",
            origSz: "3",
            timestamp: 2,
            orderType: "Limit",
          },
          {
            oid: 3,
            coin: "BTC", // perp → 丢弃
            side: "A",
            limitPx: "60000",
            sz: "0.1",
            origSz: "0.1",
            timestamp: 3,
            orderType: "Limit",
          },
        ],
      },
    );

    expect(got.length).toBe(1);
    expect(got[0]!.length).toBe(1); // spot/perp 单被过滤
    expect(got[0]![0]!.oid).toBe(1);
    expect(got[0]![0]!.coin).toBe("#5");
    expect(got[0]![0]!.side).toBe("buy"); // B→buy
  });
});

describe("subscribeL2Book：串台帧按 coin 丢弃", () => {
  it("订 '#5' 的 channel 收到 coin='#9' 的帧时不更新", () => {
    const { repo, fake } = makeHarness();
    const got: L2BookSnapshot[] = [];
    repo.subscribeL2Book("#5", (b) => got.push(b));

    const frame = (coin: string): unknown => ({
      coin,
      time: 1700000000000,
      levels: [[{ px: "0.4", sz: "10", n: 2 }], [{ px: "0.41", sz: "5", n: 1 }]],
    });

    fake.push("l2Book", { coin: "#5" }, frame("#9")); // 串台 → 丢弃
    expect(got.length).toBe(0);

    fake.push("l2Book", { coin: "#5" }, frame("#5"));
    expect(got.length).toBe(1);
    expect(got[0]!.coin).toBe("#5");
    expect(got[0]!.bids).toEqual([{ px: "0.4", sz: "10" }]);
  });
});
