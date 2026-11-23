import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { CryptoWindow, CryptoWindowPhase } from "../../entities/CryptoWindow";
import {
  projectMarketLifecycle,
  projectUpDownLifecycle,
  upDownWinnerDirection,
  type LifecycleSide,
} from "./marketLifecycle";

const side = (tokenId: string, label: string, price: number): LifecycleSide => ({
  tokenId,
  label,
  price: new BigNumber(price),
});

const window = (
  phase: CryptoWindowPhase,
  openPrice: number | null = 100,
  closePrice: number | null = null,
): CryptoWindow => ({
  phase,
  openPrice: openPrice === null ? null : new BigNumber(openPrice),
  closePrice: closePrice === null ? null : new BigNumber(closePrice),
});

const liveSides = [side("yes", "Yes", 0.6), side("no", "No", 0.4)] as const;

describe("projectMarketLifecycle", () => {
  it("未裁决 → open（出票据）", () => {
    expect(projectMarketLifecycle({ isResolved: false, sides: liveSides })).toEqual({
      phase: "open",
    });
  });

  it("已裁决 → resolved，赢家取价恰为 1 的那侧", () => {
    expect(
      projectMarketLifecycle({
        isResolved: true,
        sides: [side("yes", "Yes", 1), side("no", "No", 0)],
      }),
    ).toEqual({ phase: "resolved", winner: { tokenId: "yes", label: "Yes" } });
  });

  it("赢家在第二侧时同样认得（不靠下标）", () => {
    expect(
      projectMarketLifecycle({
        isResolved: true,
        sides: [side("yes", "Yes", 0), side("no", "No", 1)],
      }),
    ).toEqual({ phase: "resolved", winner: { tokenId: "no", label: "No" } });
  });

  it("🔴 0.985 不是赢家——50-50 裁决 / 价未落地时 winner 为 null，不猜", () => {
    expect(
      projectMarketLifecycle({
        isResolved: true,
        sides: [side("yes", "Yes", 0.5), side("no", "No", 0.5)],
      }),
    ).toEqual({ phase: "resolved", winner: null });
  });

  it("🔴 未裁决时 0.985 仍是 open——市场定价不是结果（实测窗口结束前一刻即此值）", () => {
    expect(
      projectMarketLifecycle({
        isResolved: false,
        sides: [side("up", "Up", 0.985), side("down", "Down", 0.015)],
      }),
    ).toEqual({ phase: "open" });
  });
});

describe("projectUpDownLifecycle", () => {
  const upDownSides = [side("up", "Up", 0.5), side("down", "Down", 0.5)] as const;
  const base = {
    isResolved: false,
    sides: upDownSides,
    bookEnded: false,
    upTokenId: "up",
    downTokenId: "down",
  };

  it.each([["pending"], ["live"]] as const)("窗口 %s → open", (phase) => {
    expect(projectUpDownLifecycle({ ...base, window: window(phase) })).toEqual({ phase: "open" });
  });

  it("窗口 awaiting → awaitingResolution", () => {
    expect(projectUpDownLifecycle({ ...base, window: window("awaiting") })).toEqual({
      phase: "awaitingResolution",
    });
  });

  it("窗口 settled 且终局价高于起始价 → resolved / Up 赢", () => {
    expect(projectUpDownLifecycle({ ...base, window: window("settled", 100, 110) })).toEqual({
      phase: "resolved",
      winner: { tokenId: "up", label: "Up" },
    });
  });

  it("窗口 settled 且终局价低于起始价 → resolved / Down 赢", () => {
    expect(projectUpDownLifecycle({ ...base, window: window("settled", 100, 90) })).toEqual({
      phase: "resolved",
      winner: { tokenId: "down", label: "Down" },
    });
  });

  it("窗口 settled 但恰好持平 → winner 为 null（既没越过也没跌破，不染成任一方赢）", () => {
    expect(projectUpDownLifecycle({ ...base, window: window("settled", 100, 100) })).toEqual({
      phase: "resolved",
      winner: null,
    });
  });

  it("🔴 官网时序：窗口 settled 时链上尚未裁决，也照样出结果", () => {
    expect(
      projectUpDownLifecycle({
        ...base,
        isResolved: false,
        bookEnded: false,
        window: window("settled", 100, 110),
      }),
    ).toEqual({ phase: "resolved", winner: { tokenId: "up", label: "Up" } });
  });

  it("🔴 裁决落地后以裁决为准，压过窗口结果（钱按 token 结算）", () => {
    expect(
      projectUpDownLifecycle({
        ...base,
        isResolved: true,
        sides: [side("up", "Up", 0), side("down", "Down", 1)],
        // 窗口说 Up 赢，链上说 Down 赢 —— 取链上。
        window: window("settled", 100, 110),
      }),
    ).toEqual({ phase: "resolved", winner: { tokenId: "down", label: "Down" } });
  });

  it("🔴 代理挂（window 为 null）→ 落回通用判据，活盘照常给票据（fail-open）", () => {
    expect(projectUpDownLifecycle({ ...base, window: null })).toEqual({ phase: "open" });
  });

  it("代理挂但盘口已终结 → 仍认得 awaitingResolution", () => {
    expect(projectUpDownLifecycle({ ...base, window: null, bookEnded: true })).toEqual({
      phase: "awaitingResolution",
    });
  });
});

describe("upDownWinnerDirection —— 赢家 token → 涨跌方向（A-18 D8）", () => {
  const winner = (tokenId: string) => ({ tokenId, label: "whatever" });

  it("按 token 比对，**不看 label**（label 叫什么都不影响方向）", () => {
    expect(upDownWinnerDirection(winner("up-token"), "up-token", "down-token")).toBe("up");
    expect(upDownWinnerDirection(winner("down-token"), "up-token", "down-token")).toBe("down");
  });

  it("🔴 无赢家（未裁决 / 平局 / 50-50）→ null，不猜任何一方赢", () => {
    expect(upDownWinnerDirection(null, "up-token", "down-token")).toBeNull();
  });

  it("🔴 token 对不上任何一侧 → null，不回落 `down`", () => {
    // 两侧都不匹配时若写成 `=== up ? "up" : "down"`，一个陌生 token 会被静默画成「跌」。
    expect(upDownWinnerDirection(winner("stranger"), "up-token", "down-token")).toBeNull();
  });
});
