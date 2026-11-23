/**
 * closeVerdict —— 平仓 / 反手裁决的唯一判定。
 *
 * 接手 `canSubmitCloseDraft`（已随 SIGLA-443 退役）的全部门控用例，并补上它没覆盖的
 * **市价平仓**那一档——正是此前壳里手搓谓词的那条路。`isPending` 不在本函数（归写动作折叠）。
 */
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { PerpMarket } from "../../domain/entities/PerpMarket";
import { Position } from "../../domain/entities/Position";
import {
  resolveCloseVerdict,
  resolveReverseVerdict,
  resolveTrailingStopCloseVerdict,
} from "./closeVerdict";

const chaseDraft = {
  boundary: { boundaryPrice: null, distanceExceeded: false, valid: true },
  currentPrice: new BigNumber("50000"),
};
const plan = {
  lotSize: new BigNumber("0.1"),
  sizeStr: "0.1",
  estPnl: null,
  belowMinNotional: false,
  exceedsPosition: false,
};

const position = new Position({
  coin: "BTC",
  signedSize: "1",
  entryPrice: "50000",
  leverage: 10,
  marginMode: "cross",
});
const flat = new Position({
  coin: "BTC",
  signedSize: "0",
  entryPrice: "50000",
  leverage: 10,
  marginMode: "cross",
});

describe("resolveCloseVerdict", () => {
  it("三种模式在价与量齐备时都放行", () => {
    expect(resolveCloseVerdict({ mode: "market", plan, mid: "50000" }).canSubmit).toBe(true);
    expect(resolveCloseVerdict({ mode: "limit", plan, validLimitPrice: true }).canSubmit).toBe(
      true,
    );
    expect(resolveCloseVerdict({ mode: "chase", plan, chaseDraft }).canSubmit).toBe(true);
  });

  it("数量超过持仓 → reduceOnlyTooLarge（三模式同裁决，先于价判定）", () => {
    const over = { ...plan, exceedsPosition: true };
    const blocked = { canSubmit: false, reason: "reduceOnlyTooLarge" };
    expect(resolveCloseVerdict({ mode: "market", plan: over, mid: undefined })).toEqual(blocked);
    expect(resolveCloseVerdict({ mode: "limit", plan: over, validLimitPrice: true })).toEqual(
      blocked,
    );
    expect(resolveCloseVerdict({ mode: "chase", plan: over, chaseDraft })).toEqual(blocked);
  });

  it("市价缺 mid / 限价价无效 / chase 无当前价 → missingPrice", () => {
    expect(resolveCloseVerdict({ mode: "market", plan, mid: undefined })).toEqual({
      canSubmit: false,
      reason: "missingPrice",
    });
    expect(resolveCloseVerdict({ mode: "limit", plan, validLimitPrice: false })).toEqual({
      canSubmit: false,
      reason: "missingPrice",
    });
    expect(
      resolveCloseVerdict({
        mode: "chase",
        plan,
        chaseDraft: { ...chaseDraft, currentPrice: null },
      }),
    ).toEqual({ canSubmit: false, reason: "missingPrice" });
  });

  it("chase 边界不合法 → chaseBoundaryInvalid（与缺价分开，壳可给不同文案）", () => {
    expect(
      resolveCloseVerdict({
        mode: "chase",
        plan,
        chaseDraft: { ...chaseDraft, boundary: { ...chaseDraft.boundary, valid: false } },
      }),
    ).toEqual({ canSubmit: false, reason: "chaseBoundaryInvalid" });
  });

  it("sub-lot 截断到 0 → noPosition，三种模式一致", () => {
    const subLot = { ...plan, lotSize: new BigNumber(0), sizeStr: "0" };
    expect(resolveCloseVerdict({ mode: "market", plan: subLot, mid: "50000" })).toEqual({
      canSubmit: false,
      reason: "noPosition",
    });
    expect(resolveCloseVerdict({ mode: "limit", plan: subLot, validLimitPrice: true })).toEqual({
      canSubmit: false,
      reason: "noPosition",
    });
    expect(resolveCloseVerdict({ mode: "chase", plan: subLot, chaseDraft })).toEqual({
      canSubmit: false,
      reason: "noPosition",
    });
  });

  it("部分平仓低于最小名义额 → belowMinNotional，三种模式一致", () => {
    const tiny = { ...plan, belowMinNotional: true };
    expect(resolveCloseVerdict({ mode: "market", plan: tiny, mid: "50000" })).toEqual({
      canSubmit: false,
      reason: "belowMinNotional",
    });
    expect(resolveCloseVerdict({ mode: "limit", plan: tiny, validLimitPrice: true })).toEqual({
      canSubmit: false,
      reason: "belowMinNotional",
    });
    expect(resolveCloseVerdict({ mode: "chase", plan: tiny, chaseDraft })).toEqual({
      canSubmit: false,
      reason: "belowMinNotional",
    });
  });

  it("量的问题先于价报出（缺价同时 sub-lot 时报 noPosition）", () => {
    expect(
      resolveCloseVerdict({
        mode: "market",
        plan: { ...plan, lotSize: new BigNumber(0) },
        mid: undefined,
      }),
    ).toEqual({ canSubmit: false, reason: "noPosition" });
  });
});

describe("resolveReverseVerdict", () => {
  it("有仓有价即放行", () => {
    expect(resolveReverseVerdict({ position, mid: "50000" }).canSubmit).toBe(true);
  });

  it("无仓 / 弹窗未开 → noPosition；缺价 → missingPrice", () => {
    expect(resolveReverseVerdict({ position: flat, mid: "50000" })).toEqual({
      canSubmit: false,
      reason: "noPosition",
    });
    expect(resolveReverseVerdict({ position: null, mid: "50000" })).toEqual({
      canSubmit: false,
      reason: "noPosition",
    });
    expect(resolveReverseVerdict({ position, mid: undefined })).toEqual({
      canSubmit: false,
      reason: "missingPrice",
    });
  });

  it("反手不受部分平仓最小名义额约束（整仓 2× 反向）", () => {
    expect(resolveReverseVerdict({ position, mid: "1" }).canSubmit).toBe(true);
  });
});

describe("resolveTrailingStopCloseVerdict — 持仓行 Trailing 平仓裁决（SIGLA-541）", () => {
  const market = new PerpMarket({
    coin: "BTC",
    assetIndex: 0,
    szDecimals: 3,
    maxLeverage: 50,
    onlyIsolated: false,
    isDelisted: false,
  });
  const base = {
    plan,
    market,
    retracement: "20",
    retracementUnit: "percent" as const,
    activationEnabled: false,
    activationPrice: "",
  };

  it("量与回撤齐备即放行（激活价可选，不勾不拦）", () => {
    expect(resolveTrailingStopCloseVerdict(base)).toEqual({ canSubmit: true });
  });

  it("sub-lot 量 → noPosition（与兄弟弹窗同一条判据）", () => {
    expect(
      resolveTrailingStopCloseVerdict({
        ...base,
        plan: { ...plan, lotSize: new BigNumber(0), sizeStr: "0" },
      }),
    ).toEqual({ canSubmit: false, reason: "noPosition" });
  });

  it("回撤空 → missingTrailingRetracement；非正 / NaN / 超 4 位小数 → invalidTrailingRetracement", () => {
    expect(resolveTrailingStopCloseVerdict({ ...base, retracement: "" })).toEqual({
      canSubmit: false,
      reason: "missingTrailingRetracement",
    });
    for (const bad of ["0", "-5", "abc", "20.00001"]) {
      expect(resolveTrailingStopCloseVerdict({ ...base, retracement: bad })).toEqual({
        canSubmit: false,
        reason: "invalidTrailingRetracement",
      });
    }
  });

  it("USDC 档不受 4 位小数上限约束（价差步长可小于 tick）", () => {
    expect(
      resolveTrailingStopCloseVerdict({
        ...base,
        retracementUnit: "absolute",
        retracement: "0.000001",
      }),
    ).toEqual({ canSubmit: true });
  });

  it("勾了激活价：空 → missing，超 tick 精度 → invalid", () => {
    expect(
      resolveTrailingStopCloseVerdict({ ...base, activationEnabled: true, activationPrice: "" }),
    ).toEqual({ canSubmit: false, reason: "missingTrailingActivationPrice" });
    expect(
      resolveTrailingStopCloseVerdict({
        ...base,
        activationEnabled: true,
        activationPrice: "50000.123456789",
      }),
    ).toEqual({ canSubmit: false, reason: "invalidTrailingActivationPrice" });
    expect(
      resolveTrailingStopCloseVerdict({
        ...base,
        activationEnabled: true,
        activationPrice: "50000",
      }),
    ).toEqual({ canSubmit: true });
  });

  it("勾了激活价却填 0 / 负数 / NaN → invalidTrailingActivationPrice（isValidPriceTick 对整数恒真）", () => {
    for (const bad of ["0", "-5", "abc"]) {
      expect(
        resolveTrailingStopCloseVerdict({
          ...base,
          activationEnabled: true,
          activationPrice: bad,
        }),
      ).toEqual({ canSubmit: false, reason: "invalidTrailingActivationPrice" });
    }
  });

  it("部分平仓低于最小名义额 → belowMinNotional（排在回撤校验之后）", () => {
    expect(
      resolveTrailingStopCloseVerdict({ ...base, plan: { ...plan, belowMinNotional: true } }),
    ).toEqual({ canSubmit: false, reason: "belowMinNotional" });
    // 回撤本身先坏 ⇒ 先报回撤，不被 min-notional 抢答。
    expect(
      resolveTrailingStopCloseVerdict({
        ...base,
        retracement: "",
        plan: { ...plan, belowMinNotional: true },
      }),
    ).toEqual({ canSubmit: false, reason: "missingTrailingRetracement" });
  });
});
