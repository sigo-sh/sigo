import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { PredictionEventTrade } from "../../entities/PredictionEventTrade";
import { eventTradeRenderKey, reconcileEventTrades } from "./eventTradeReconciliation";

const HASH_A = "0xd0c4e79c748791500e73180d5ffb7d1dea25639b11aa2f9dbda70f730cd0163d";
const HASH_B = "0xe3b3d8216107471bb372f72b9a090df186f6a92206905b165c129fe04fe3c341";

function trade(
  source: "ordinary" | "updown",
  overrides: Partial<ConstructorParameters<typeof PredictionEventTrade>[0]> = {},
): PredictionEventTrade {
  return new PredictionEventTrade({
    proxyWallet: "0x1111111111111111111111111111111111111111",
    displayName: { kind: "handle", value: `${source}-maker` },
    avatarUrl: null,
    side: "BUY",
    assetId: `${source}-yes-token`,
    price: new BigNumber("0.123"),
    size: new BigNumber("100.07"),
    timestamp: new BigNumber("1786100704"),
    marketTitle: source === "ordinary" ? "Ordinary event" : "Bitcoin Up or Down",
    outcome: source === "ordinary" ? "Yes" : "Up",
    transactionHash: HASH_A,
    ...overrides,
  });
}

describe("reconcileEventTrades", () => {
  it("普通 event 同 transaction 的互补参与者行都保留，反证 hash-as-row-id", () => {
    const rows = [
      trade("ordinary"),
      trade("ordinary", {
        proxyWallet: "0x2222222222222222222222222222222222222222",
        assetId: "ordinary-no-token",
        price: new BigNumber("0.877"),
        outcome: "No",
      }),
    ];

    const result = reconcileEventTrades(rows, []);

    expect(result.trades).toHaveLength(2);
    expect(result.trades.map((row) => row.outcome)).toEqual(["No", "Yes"]);
    expect(result.hasIdentityCollision).toBe(false);
  });

  it("UpDown REST all-participant 整组替换 optimistic RTDS 组，反证默认 taker-only", () => {
    const optimistic = [
      trade("updown", { size: new BigNumber("5") }),
      trade("updown", {
        proxyWallet: "0x2222222222222222222222222222222222222222",
        size: new BigNumber("10"),
      }),
      trade("updown", {
        proxyWallet: "0x3333333333333333333333333333333333333333",
        assetId: "updown-down-token",
        outcome: "Down",
        size: new BigNumber("20"),
      }),
      trade("updown", {
        proxyWallet: "0x4444444444444444444444444444444444444444",
        side: "SELL",
        size: new BigNumber("40"),
      }),
    ];
    const indexedRestGroup = Array.from({ length: 12 }, (_, index) =>
      trade("updown", {
        proxyWallet: `0x${String(index + 1).padStart(40, "0")}`,
        size: new BigNumber(String(index + 1)),
        transactionHash: HASH_A.toUpperCase().replace("0X", "0x"),
      }),
    );

    const result = reconcileEventTrades(indexedRestGroup, optimistic);

    expect(result.trades).toHaveLength(12);
    expect(result.trades.every((row) => row.transactionHash.toLowerCase() === HASH_A)).toBe(true);
    expect(result.trades.map((row) => row.size.toFixed()).sort()).toContain("12");
  });

  it("只抑制同 source exact duplicate，保留可区分 fills，并报告 fingerprint collision", () => {
    const exact = trade("updown", { size: new BigNumber("5") });
    const distinguishableFill = trade("updown", {
      proxyWallet: "0x2222222222222222222222222222222222222222",
      size: new BigNumber("5"),
    });
    const collidingMetadata = trade("updown", {
      displayName: { kind: "handle", value: "renamed-maker" },
      size: new BigNumber("5"),
    });

    expect(reconcileEventTrades([], [exact, exact, distinguishableFill]).trades).toHaveLength(2);
    expect(reconcileEventTrades([], [exact, collidingMetadata]).hasIdentityCollision).toBe(true);
    expect(eventTradeRenderKey(exact)).not.toBe(eventTradeRenderKey(collidingMetadata));
  });

  it("按 payload trade timestamp 倒序稳定排序，同刻以 hash/fingerprint tie-break", () => {
    const result = reconcileEventTrades(
      [],
      [
        trade("ordinary", { transactionHash: HASH_B, timestamp: new BigNumber("10") }),
        trade("ordinary", { transactionHash: HASH_A, timestamp: new BigNumber("9") }),
        trade("ordinary", {
          transactionHash: HASH_A,
          timestamp: new BigNumber("10"),
          size: new BigNumber("2"),
        }),
        trade("ordinary", {
          transactionHash: HASH_A,
          timestamp: new BigNumber("10"),
          size: new BigNumber("1"),
        }),
      ],
    );

    expect(result.trades.map((row) => `${row.transactionHash}:${row.size.toFixed()}`)).toEqual([
      `${HASH_A}:1`,
      `${HASH_A}:2`,
      `${HASH_B}:100.07`,
      `${HASH_A}:100.07`,
    ]);
  });
});
