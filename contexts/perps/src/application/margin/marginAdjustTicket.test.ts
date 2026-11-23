/**
 * marginAdjustTicket 纯核：草稿编辑（越界保留 / 百分比反填 / 切 tab 清空）与唯一可提交裁决。
 */
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { PerpMarket } from "../../domain/entities/PerpMarket";
import { Position } from "../../domain/entities/Position";
import {
  assessMarginAdjust,
  INITIAL_MARGIN_ADJUST_DRAFT,
  reduceMarginAdjust,
  type MarginAdjustContext,
  type MarginAdjustDraft,
  type MarginAdjustIntent,
} from "./marginAdjustTicket";

// isolated 5x：notional=50000、marginUsed=10000；mark=50000 → maxReducible=10000−max(mm5000,10%×50000=5000)=5000
const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 5,
  onlyIsolated: false,
  isDelisted: false,
});
const position = new Position({
  coin: "BTC",
  signedSize: "1",
  entryPrice: "50000",
  leverage: 5,
  marginMode: "isolated",
  marginUsed: "10000",
});
const ctx: MarginAdjustContext = {
  position,
  market,
  markPrice: "50000",
  maxAddable: new BigNumber(2000),
};

function apply(
  intents: ReadonlyArray<MarginAdjustIntent>,
  context: MarginAdjustContext = ctx,
): MarginAdjustDraft {
  return intents.reduce(
    (draft, intent) => reduceMarginAdjust(draft, intent, context),
    INITIAL_MARGIN_ADJUST_DRAFT,
  );
}

describe("marginAdjustTicket — add", () => {
  it("空金额、零金额、负金额均不可提交", () => {
    for (const amount of ["", "0", "abc", "-5"]) {
      const a = assessMarginAdjust({ tab: "add", amount }, ctx);
      expect(a.canSubmit).toBe(false);
      expect(a.preview).toBeUndefined();
    }
  });

  it("金额 → percent / 正向 deltaUsdc / 预览；越界不夹取（SIGLA-1226）", () => {
    const draft = apply([{ type: "setAmount", amount: "500" }]);
    const a = assessMarginAdjust(draft, ctx);
    expect(a.max.toFixed()).toBe("2000");
    expect(a.percent).toBe(25);
    expect(a.deltaUsdc).toBe("500");
    expect(a.canSubmit).toBe(true);
    expect(a.preview).toBeDefined();

    const over = apply([{ type: "setAmount", amount: "5000" }]);
    expect(over.amount).toBe("5000");
    const overAssessment = assessMarginAdjust(over, ctx);
    expect(overAssessment.overMax).toBe(true);
    expect(overAssessment.canSubmit).toBe(false);
    expect(overAssessment.preview).toBeUndefined();
  });

  it("setPercent 反填金额（max×percent/100，6dp ROUND_FLOOR）", () => {
    expect(apply([{ type: "setPercent", percent: 50 }]).amount).toBe("1000");
  });

  it("6dp 取整后为 0 的金额不可提交（提交串与裁决同源）", () => {
    const a = assessMarginAdjust({ tab: "add", amount: "0.0000001" }, ctx);
    expect(a.deltaUsdc).toBe("0");
    expect(a.canSubmit).toBe(false);
  });

  it("上限在编辑后缩小导致越界时不可提交", () => {
    const a = assessMarginAdjust(
      { tab: "add", amount: "1500" },
      { ...ctx, maxAddable: new BigNumber(1000) },
    );
    expect(a.canSubmit).toBe(false);
  });

  it("maxAddable 缺省按 0", () => {
    expect(
      assessMarginAdjust(INITIAL_MARGIN_ADJUST_DRAFT, {
        ...ctx,
        maxAddable: undefined,
      }).max.toFixed(),
    ).toBe("0");
  });
});

describe("marginAdjustTicket — reduce", () => {
  it("切 reduce 清金额、max 切 maxReducible、deltaUsdc 取负", () => {
    const switched = apply([
      { type: "setAmount", amount: "500" },
      { type: "setTab", tab: "reduce" },
    ]);
    expect(switched).toEqual({ tab: "reduce", amount: "" });
    expect(assessMarginAdjust(switched, ctx).max.toFixed()).toBe("5000");

    const a = assessMarginAdjust({ tab: "reduce", amount: "1000" }, ctx);
    expect(a.deltaUsdc).toBe("-1000");
    expect(a.canSubmit).toBe(true);
  });
});

describe("marginAdjustTicket — 无 mark", () => {
  it("markPrice 缺省 → 不可提交、无预览、reduce 上限 0", () => {
    const noMark = { ...ctx, markPrice: undefined };
    const a = assessMarginAdjust({ tab: "add", amount: "500" }, noMark);
    expect(a.canSubmit).toBe(false);
    expect(a.preview).toBeUndefined();
    expect(assessMarginAdjust({ tab: "reduce", amount: "" }, noMark).max.toFixed()).toBe("0");
  });
});
