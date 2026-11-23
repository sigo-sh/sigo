/**
 * SpotSubscriptionRepository 集成测（ADR-0051）：配**真** HyperliquidTransport +
 * FakeSubscriptionClient 灌帧 → repo 真解码 → domain 终态。跨 context 复用 shared-kernel
 * 的集成层原语（对 perps 同一 FakeSubscriptionClient）。
 *
 * 覆盖 spot 特有语义：
 * - openOrders channel 全品类共存 → 按协议 coin 语法筛 spot，`@{index}` 与
 *   `BASE/QUOTE` 兼容形态均保留，perp 单（"BTC"）被丢弃；side A→sell 归一化。
 * - spotState channel → balances 透传。
 * - l2Book 串台帧按 coin 丢弃（wsCoin identifier 如 "@147"）。
 *
 * fixture shape 以 HL 官方文档为准（协议回归基线）。
 */
import { describe, expect, it, vi } from "vitest";

import { HyperliquidTransport } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import type { SpotOpenOrder } from "../domain/entities/SpotOpenOrder";
import { SpotSubscriptionRepository, type SpotL2BookSnapshot } from "./SpotSubscriptionRepository";

const ADDR = "0x7fea6971eb1663623690edbb779a05dd9440d824" as never;

function makeHarness() {
  const transport = new HyperliquidTransport();
  const fake = new FakeSubscriptionClient();
  const repo = new SpotSubscriptionRepository(transport, fake.client);
  return { transport, repo, fake };
}

describe("subscribeOpenOrders：全品类 channel 筛 spot", () => {
  it("混含 @{index}、BASE/QUOTE 与 perp 单时只留 spot；side A→sell 归一化", () => {
    const { repo, fake } = makeHarness();
    const got: ReadonlyArray<SpotOpenOrder>[] = [];
    repo.subscribeOpenOrders(ADDR, (o) => got.push(o));

    fake.push(
      "openOrders",
      { user: ADDR },
      {
        orders: [
          {
            oid: 1,
            coin: "@1035", // spot 协议 market ID → 保留
            side: "A",
            limitPx: "20",
            sz: "3",
            origSz: "3",
            timestamp: 1,
            orderType: "Limit",
          },
          {
            oid: 3,
            coin: "PURR/USDC", // 首个 spot pair 的兼容形态 → 保留
            side: "B",
            limitPx: "0.1",
            sz: "10",
            origSz: "10",
            timestamp: 3,
            orderType: "Limit",
          },
          {
            oid: 2,
            coin: "BTC", // perp → 丢弃
            side: "B",
            limitPx: "60000",
            sz: "0.1",
            origSz: "0.1",
            timestamp: 2,
            orderType: "Limit",
          },
        ],
      },
    );

    expect(got.length).toBe(1);
    expect(got[0]!.length).toBe(2); // perp 单被过滤
    expect(got[0]!.map((order) => order.coin)).toEqual(["@1035", "PURR/USDC"]);
    expect(got[0]![0]!.side).toBe("sell"); // A→sell
  });
});

describe("subscribeSpotAccountState：账户状态透传", () => {
  it("spotState 帧解出完整精度 balances 与 PM 服务端风险字段；无 spotState 的帧不发", () => {
    const { repo, fake } = makeHarness();
    const got: Array<{
      readonly balances: ReadonlyArray<{ readonly coin: string }>;
      readonly portfolioMarginRatio?: string;
      readonly tokenToPortfolioBorrowRatio: ReadonlyArray<readonly [number, string]>;
    }> = [];
    repo.subscribeSpotAccountState(ADDR, (state) => got.push(state));

    // 无 spotState → 不发
    fake.push("spotState", { user: ADDR }, {});
    expect(got.length).toBe(0);

    fake.push(
      "spotState",
      { user: ADDR },
      {
        spotState: {
          balances: [{ coin: "USDC", token: 0, total: "859.08776", hold: "0", entryNtl: "0" }],
          portfolioMarginRatio: "0.81234",
          tokenToPortfolioBorrowRatio: [
            [0, "1.2"],
            [150, "0.4"],
          ],
        },
      },
    );
    expect(got.length).toBe(1);
    expect(got[0]!.balances[0]!.coin).toBe("USDC");
    expect(got[0]!.portfolioMarginRatio).toBe("0.81234");
    expect(got[0]!.tokenToPortfolioBorrowRatio).toEqual([
      [0, "1.2"],
      [150, "0.4"],
    ]);
  });

  // SIGLA-702：webData2 被 HL 下线后订阅失败被静默吞掉，线上「实时余额」死了一段时间没人知道。
  // 这条守住的是「订阅没被上游受理」这一类故障必须能传到调用方，而不是订到一条永不推帧的死 channel。
  it("订阅被上游拒收时 onError 收到错误，且不冒充成一帧空数据", async () => {
    const { repo, fake } = makeHarness();
    const rejected = new Error("Error parsing JSON into valid websocket request");
    fake.failOpen("spotState", { user: ADDR }, rejected);

    const got: unknown[] = [];
    const errors: unknown[] = [];
    repo.subscribeSpotAccountState(
      ADDR,
      (state) => got.push(state),
      (error) => errors.push(error),
    );

    await vi.waitFor(() => expect(errors).toEqual([rejected]));
    expect(got).toEqual([]);
  });
});

describe("subscribeL2Book：串台帧按 coin 丢弃", () => {
  it("订 '@147' 的 channel 收到 coin='@999' 的帧时不更新", () => {
    const { repo, fake } = makeHarness();
    const got: SpotL2BookSnapshot[] = [];
    repo.subscribeL2Book("@147", (b) => got.push(b));

    const frame = (coin: string): unknown => ({
      coin,
      time: 1700000000000,
      levels: [[{ px: "20", sz: "3", n: 2 }], [{ px: "21", sz: "1", n: 1 }]],
    });

    fake.push("l2Book", { coin: "@147" }, frame("@999")); // 串台 → 丢弃
    expect(got.length).toBe(0);

    fake.push("l2Book", { coin: "@147" }, frame("@147"));
    expect(got.length).toBe(1);
    expect(got[0]!.coin).toBe("@147");
    expect(got[0]!.bids).toEqual([{ px: "20", sz: "3" }]);
  });
});
