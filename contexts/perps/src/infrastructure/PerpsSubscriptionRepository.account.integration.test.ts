/**
 * PerpsSubscriptionRepository 账户 channel 解码（ADR-0015 #05）：
 * - subscribeAccountSummary：perp clearinghouseState + spot spotState 合并（unified 口径），
 *   perp 未到不发、spot 缺省回退纯 perp。
 * - subscribeAllDexsClearinghouseState：allDexsClearinghouseState 全量帧归一化为 Published Language 风险切片（另含持仓切片）。
 * - subscribeOpenOrders / subscribeUserFills：解码为 DTO（side 归一化、isSnapshot 透传）。
 * 配**真** HyperliquidTransport + FakeSubscriptionClient 灌帧（ADR-0051 集成层原语）：
 * 账户各 channel 均 `client.method({ user: addr }, cb)`，故 emit 只需方法名。
 */
import { describe, expect, it } from "vitest";

import { HyperliquidTransport } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import type { OpenOrder, UserFill } from "../domain/entities/AccountDto";
import type { AccountSummary } from "../domain/entities/AccountSummary";
import {
  PerpsSubscriptionRepository,
  type AllDexsClearinghouseFrame,
} from "./PerpsSubscriptionRepository";

const ADDR = "0x7fea6971eb1663623690edbb779a05dd9440d824" as never;

function makeRepo() {
  const transport = new HyperliquidTransport();
  const fake = new FakeSubscriptionClient();
  const repo = new PerpsSubscriptionRepository(transport, fake.client);
  return {
    repo,
    emit: (method: string, raw: unknown, params: Record<string, unknown> = { user: ADDR }) =>
      fake.push(method, params, raw),
  };
}

const PERP_RAW = {
  marginSummary: { accountValue: "39.38", totalMarginUsed: "17.6" },
  withdrawable: "5.44",
  assetPositions: [
    {
      position: {
        coin: "SOL",
        szi: "0.2",
        entryPx: "66.5",
        leverage: { value: 5, type: "cross" as const },
        unrealizedPnl: "1.5",
      },
    },
  ],
};
const SPOT_RAW = { balances: [{ coin: "USDC", total: "859.08776", hold: "17.6" }] };

describe("subscribeAccountSummary", () => {
  it("perp 未到时不发；perp 到达即发（无 spot 回退纯 perp 口径）", () => {
    const { repo, emit } = makeRepo();
    const got: AccountSummary[] = [];
    repo.subscribeAccountSummary(ADDR, (s) => got.push(s));

    // 只 spot 先到 → 不发（summary 必须有 perp 维度）
    emit("spotState", { spotState: SPOT_RAW });
    expect(got.length).toBe(0);

    // perp 到 → 发一条，spot 仍以上次为准（上面 spot 已缓存）
    emit("clearinghouseState", { clearinghouseState: PERP_RAW });
    expect(got.length).toBe(1);
    expect(got[0]!.accountValue.toString()).toBe("39.38");
    expect(got[0]!.positions.length).toBe(1);
    // spot 先于 perp 缓存 → 合并已带 spot
    expect(got[0]!.spotUsdcTotal?.toString()).toBe("859.08776");
    expect(got[0]!.maxWithdrawableForMode(true).toString()).toBe("841.48776");
  });

  it("perp 先到（无 spot）回退纯 perp；spot 后到重算带 spot", () => {
    const { repo, emit } = makeRepo();
    const got: AccountSummary[] = [];
    repo.subscribeAccountSummary(ADDR, (s) => got.push(s));

    emit("clearinghouseState", { clearinghouseState: PERP_RAW });
    expect(got.length).toBe(1);
    expect(got[0]!.spotUsdcTotal).toBeNull(); // 未取 spot → 回退

    emit("spotState", { spotState: SPOT_RAW });
    expect(got.length).toBe(2);
    expect(got[1]!.spotUsdcTotal?.toString()).toBe("859.08776");
    expect(got[1]!.maxWithdrawableForMode(true).toString()).toBe("841.48776");
  });
});

describe("subscribeAllDexsClearinghouseState 风险切片", () => {
  it("解码多 DEX 的 margin、cross、maintenance、isolated margin 与完整 positions", () => {
    const { repo, emit } = makeRepo();
    const snapshots: AllDexsClearinghouseFrame["risk"][] = [];
    repo.subscribeAllDexsClearinghouseState(ADDR, (frame) => snapshots.push(frame.risk));

    emit("allDexsClearinghouseState", {
      user: ADDR,
      clearinghouseStates: [
        [
          "",
          {
            marginSummary: { accountValue: "100.25", totalNtlPos: "80.5" },
            crossMarginSummary: { accountValue: "90", totalNtlPos: "70" },
            crossMaintenanceMarginUsed: "4.5",
            withdrawable: "20",
            assetPositions: [
              {
                position: {
                  coin: "BTC",
                  szi: "0.001",
                  entryPx: "90000",
                  leverage: { value: 10, type: "cross" },
                  marginUsed: "8",
                  unrealizedPnl: "1.25",
                },
              },
              {
                position: {
                  coin: "ETH",
                  szi: "0.1",
                  entryPx: "2000",
                  leverage: { value: 5, type: "isolated", rawUsd: "-190" },
                  marginUsed: "10.5",
                  unrealizedPnl: "-0.25",
                },
              },
            ],
          },
        ],
        [
          "xyz",
          {
            marginSummary: { accountValue: "50", totalNtlPos: "40" },
            crossMarginSummary: { accountValue: "45", totalNtlPos: "35" },
            crossMaintenanceMarginUsed: "2",
            withdrawable: "5",
            assetPositions: [
              {
                position: {
                  coin: "xyz:NVDA",
                  szi: "2",
                  entryPx: "150",
                  leverage: { value: 3, type: "isolated", rawUsd: "-280" },
                  marginUsed: "5",
                  unrealizedPnl: "3",
                },
              },
            ],
          },
        ],
      ],
    });

    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toHaveLength(2);
    expect(snapshots[0]?.[0]?.dex).toBe("");
    expect(snapshots[0]?.[0]?.marginSummary.accountValue.toFixed()).toBe("100.25");
    expect(snapshots[0]?.[0]?.crossMarginSummary.totalNotionalPosition.toFixed()).toBe("70");
    expect(snapshots[0]?.[0]?.crossMaintenanceMargin.toFixed()).toBe("4.5");
    expect(snapshots[0]?.[0]?.isolatedMargin.toFixed()).toBe("10.5");
    expect(
      snapshots[0]?.[0]?.positions.map((position) => position.unrealizedPnl.toFixed()),
    ).toEqual(["1.25", "-0.25"]);
    expect(snapshots[0]?.[1]?.dex).toBe("xyz");
    expect(snapshots[0]?.[1]?.isolatedMargin.toFixed()).toBe("5");
  });
});

describe("subscribeAllDexsClearinghouseState 风险切片帧身份（SIGLA-909）", () => {
  const dexState = (accountValue: string, unrealizedPnl: string, irrelevantNoise?: string) => ({
    marginSummary: { accountValue, totalNtlPos: "80" },
    crossMarginSummary: { accountValue, totalNtlPos: "80" },
    crossMaintenanceMarginUsed: "4",
    withdrawable: "20",
    // 解码器不读的字段：专供「无关字段在动」那条测试制造噪音，不占用任何风险切片输入。
    ...(irrelevantNoise !== undefined ? { oid: irrelevantNoise } : {}),
    assetPositions: [
      {
        position: {
          coin: "BTC",
          leverage: { value: 10, type: "cross" },
          marginUsed: "8",
          unrealizedPnl,
        },
      },
    ],
  });
  const frame = (main: unknown, xyz: unknown) => ({
    user: ADDR,
    clearinghouseStates: [
      ["", main],
      ["xyz", xyz],
    ],
  });
  type Snapshot = AllDexsClearinghouseFrame["risk"];

  it("风险字段全没变的新帧（只有无关字段在动）交回上一帧的同一个数组", () => {
    const { repo, emit } = makeRepo();
    const got: Snapshot[] = [];
    repo.subscribeAllDexsClearinghouseState(ADDR, (frame) => got.push(frame.risk));

    emit("allDexsClearinghouseState", frame(dexState("100", "1"), dexState("50", "0")));
    emit("allDexsClearinghouseState", frame(dexState("100", "1", "21"), dexState("50", "0")));

    expect(got).toHaveLength(2);
    expect(got[1]).toBe(got[0]);
  });

  it("只有一个 DEX 变了：数组换新，未变 DEX 的切片沿用原身份，变了的切片带新值", () => {
    const { repo, emit } = makeRepo();
    const got: Snapshot[] = [];
    repo.subscribeAllDexsClearinghouseState(ADDR, (frame) => got.push(frame.risk));

    emit("allDexsClearinghouseState", frame(dexState("100", "1"), dexState("50", "0")));
    emit("allDexsClearinghouseState", frame(dexState("100", "1.5"), dexState("50", "0")));

    expect(got[1]).not.toBe(got[0]);
    expect(got[1]?.[1]).toBe(got[0]?.[1]);
    expect(got[1]?.[0]).not.toBe(got[0]?.[0]);
    expect(got[1]?.[0]?.positions[0]?.unrealizedPnl.toFixed()).toBe("1.5");
  });

  it("DEX 名单变化（少了一个）即换新数组，不沿用旧帧", () => {
    const { repo, emit } = makeRepo();
    const got: Snapshot[] = [];
    repo.subscribeAllDexsClearinghouseState(ADDR, (frame) => got.push(frame.risk));

    emit("allDexsClearinghouseState", frame(dexState("100", "1"), dexState("50", "0")));
    emit("allDexsClearinghouseState", {
      user: ADDR,
      clearinghouseStates: [["", dexState("100", "1")]],
    });

    expect(got[1]).not.toBe(got[0]);
    expect(got[1]).toHaveLength(1);
    expect(got[1]?.[0]).toBe(got[0]?.[0]);
  });
});

describe("subscribeOpenOrders", () => {
  it("解码为 OpenOrder DTO，side A→sell", () => {
    const { repo, emit } = makeRepo();
    const got: ReadonlyArray<OpenOrder>[] = [];
    repo.subscribeOpenOrders(ADDR, (o) => got.push(o));

    emit(
      "openOrders",
      {
        orders: [
          {
            oid: 1,
            coin: "ETH",
            side: "A",
            limitPx: "1700",
            sz: "0.1",
            origSz: "0.1",
            timestamp: 1,
            orderType: "Limit",
            triggerCondition: "N/A",
            triggerPx: "0",
          },
        ],
      },
      // dex: ALL_DEXS（SIGLA-1290）——不传就对不上 openOrdersChannel.open 注册的 channel key。
      { user: ADDR, dex: "ALL_DEXS" },
    );
    expect(got.length).toBe(1);
    expect(got[0]![0]!.oid).toBe(1);
    expect(got[0]![0]!.side).toBe("sell");
    // WS channel 本就回 frontend 富 shape，解码不再降级丢弃。
    expect(got[0]![0]!.orderType).toBe("Limit");
    expect(got[0]![0]!.triggerCondition).toBe("N/A");
  });
});

describe("subscribeUserFills", () => {
  it("解码为 UserFill DTO，透传 isSnapshot，side B→buy", () => {
    const { repo, emit } = makeRepo();
    const got: { fills: ReadonlyArray<UserFill>; snap: boolean }[] = [];
    repo.subscribeUserFills(ADDR, (fills, snap) => got.push({ fills, snap }));

    emit("userFills", {
      isSnapshot: true,
      fills: [
        {
          oid: 9,
          tid: 901,
          coin: "ETH",
          side: "B",
          px: "1650",
          sz: "0.2",
          time: 123,
          fee: "0.16",
          closedPnl: "0",
          hash: "0xabc",
        },
      ],
    });
    expect(got.length).toBe(1);
    expect(got[0]!.snap).toBe(true);
    expect(got[0]!.fills[0]!.side).toBe("buy");
    expect(got[0]!.fills[0]!.timestamp).toBe(123);
    // 成交历史富字段透传（fee/closedPnl/hash/tid）
    expect(got[0]!.fills[0]!.fee).toBe("0.16");
    expect(got[0]!.fills[0]!.closedPnl).toBe("0");
    expect(got[0]!.fills[0]!.hash).toBe("0xabc");
    expect(got[0]!.fills[0]!.tid).toBe(901);
  });
});
