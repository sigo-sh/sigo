import { describe, expect, it } from "vitest";

import { groupPositionBadgeOf, type GroupSpeakerPosition } from "./groupPositionBadge";

const BTC: GroupSpeakerPosition = {
  coin: "BTC",
  size: "0.5",
  positionValue: "30000",
  leverage: 5,
};
const ETH_SHORT: GroupSpeakerPosition = {
  coin: "ETH",
  size: "-2",
  positionValue: "5000",
  leverage: 10,
};

function badge(
  input: Parameters<typeof groupPositionBadgeOf>[0],
): ReturnType<typeof groupPositionBadgeOf> {
  return groupPositionBadgeOf(input);
}

describe("群持仓徽章（ADR-0278 §12）", () => {
  it("自建群：挑名义价值最大的那条，空头带方向", () => {
    expect(
      badge({ origin: "user", boundCoins: [], isOperator: false, positions: [ETH_SHORT, BTC] }),
    ).toEqual({ coin: "BTC", isLong: true, leverage: 5 });
    expect(
      badge({ origin: "user", boundCoins: [], isOperator: false, positions: [ETH_SHORT] }),
    ).toEqual({ coin: "ETH", isLong: false, leverage: 10 });
  });

  it("名义价值相等时按 coin 升序稳定取第一条", () => {
    const ZEC: GroupSpeakerPosition = {
      coin: "ZEC",
      size: "1",
      positionValue: "100",
      leverage: null,
    };
    const ATOM: GroupSpeakerPosition = {
      coin: "ATOM",
      size: "1",
      positionValue: "100",
      leverage: 2,
    };
    expect(
      badge({ origin: "user", boundCoins: [], isOperator: false, positions: [ZEC, ATOM] }),
    ).toEqual({ coin: "ATOM", isLong: true, leverage: 2 });
  });

  it("自动群只认绑定资产的仓位；没有绑定 / 没这条仓 → 不显示", () => {
    expect(
      badge({
        origin: "asset",
        boundCoins: ["BTC"],
        isOperator: false,
        positions: [BTC, ETH_SHORT],
      }),
    ).toEqual({ coin: "BTC", isLong: true, leverage: 5 });
    expect(
      badge({ origin: "asset", boundCoins: ["ETH"], isOperator: false, positions: [BTC] }),
    ).toBeNull();
    // SIGLA-2298 之前自动群还没有绑定：宁可不显示。
    expect(
      badge({ origin: "asset", boundCoins: [], isOperator: false, positions: [BTC] }),
    ).toBeNull();
    // 绑定大小写不敏感（HL coin 原样保留展示）。
    expect(
      badge({ origin: "outcome", boundCoins: ["btc"], isOperator: false, positions: [BTC] }),
    ).toEqual({ coin: "BTC", isLong: true, leverage: 5 });
  });

  it("运营账号恒不显示；零仓 / 坏数值不显示", () => {
    expect(
      badge({ origin: "user", boundCoins: [], isOperator: true, positions: [BTC] }),
    ).toBeNull();
    expect(
      badge({
        origin: "user",
        boundCoins: [],
        isOperator: false,
        positions: [
          { ...BTC, size: "0" },
          { ...ETH_SHORT, size: "abc" },
        ],
      }),
    ).toBeNull();
  });
});
