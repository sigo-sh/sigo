/**
 * positionClose —— 平仓票纯核：pct↔size 双向绑定（原 useCloseDraft 语义）+ 四模式唯一裁决与写命令。
 */
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position } from "../../../domain/entities/Position";
import type { ChaseCloseDraft } from "../chase/chaseClose";
import {
  assessPositionClose,
  initialPositionCloseDraft,
  isPositionCloseLanded,
  reducePositionClose,
  type PositionCloseContext,
  type PositionCloseDraft,
  type PositionCloseIntent,
  type PositionClosePricing,
} from "./positionClose";

const btc = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 10,
  onlyIsolated: false,
  isDelisted: false,
});
const eth = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});
// |持仓| = 2
const ctx: PositionCloseContext = {
  market: btc,
  position: new Position({
    coin: "BTC",
    signedSize: "2",
    entryPrice: "50000",
    leverage: 10,
    marginMode: "isolated",
  }),
};
const ethCtx: PositionCloseContext = {
  market: eth,
  position: new Position({
    coin: "ETH",
    signedSize: "0.5929",
    entryPrice: "2000",
    leverage: 10,
    marginMode: "isolated",
  }),
};

function apply(c: PositionCloseContext, ...intents: PositionCloseIntent[]): PositionCloseDraft {
  return intents.reduce((d, i) => reducePositionClose(d, i, c), initialPositionCloseDraft(c));
}

const LIMIT: PositionClosePricing = { mode: "limit" };
const noChase = { activeCount: 0, hasActiveFor: () => false };
function chasePricing(draft: Partial<ChaseCloseDraft> = {}): PositionClosePricing {
  return {
    mode: "chase",
    chase: {
      boundary: { boundaryPrice: null, distanceExceeded: false, valid: true },
      currentPrice: new BigNumber("51000"),
      ...draft,
    },
    ...noChase,
  };
}

describe("positionClose 草稿", () => {
  it("初始全平：sizeText=|持仓|、percentageText=100、pct=100", () => {
    const draft = initialPositionCloseDraft(ctx);
    expect(draft).toEqual({ sizeText: "2", percentageText: "100", price: "" });
    expect(assessPositionClose(draft, ctx, LIMIT).pct).toBe(100);
  });

  it("selectPercent → sizeText 联动（25% → 0.5）", () => {
    const draft = apply(ctx, { type: "selectPercent", percent: 25 });
    expect(draft.sizeText).toBe("0.5");
    expect(draft.percentageText).toBe("25");
    expect(assessPositionClose(draft, ctx, LIMIT).plan.lotSize.toFixed()).toBe("0.5");
  });

  it("editSize → 保留原始串 + 反算百分比（1 → 50%）", () => {
    const draft = apply(ctx, { type: "editSize", raw: "1" });
    expect(draft.sizeText).toBe("1");
    expect(draft.percentageText).toBe("50");
    expect(assessPositionClose(draft, ctx, LIMIT).pct).toBe(50);
  });

  it("Size→% 只舍入投影，不用整数百分比反算覆盖 selected size", () => {
    const draft = apply(ethCtx, { type: "editSize", raw: "0.01" });
    const assessment = assessPositionClose(draft, ethCtx, LIMIT);
    expect(assessment.pct).toBe(2);
    expect(draft.percentageText).toBe("2");
    expect(assessment.plan.lotSize.toFixed()).toBe("0.01");
  });

  it("百分比空串是编辑中间态，失焦重置不覆盖最后有效 close amount", () => {
    const edited = apply(ctx, { type: "editPercent", raw: "25" }, { type: "editPercent", raw: "" });
    expect(edited.percentageText).toBe("");
    expect(assessPositionClose(edited, ctx, LIMIT).pct).toBe(25);
    expect(assessPositionClose(edited, ctx, LIMIT).plan.lotSize.toFixed()).toBe("0.5");
    expect(reducePositionClose(edited, { type: "resetPercent" }, ctx).percentageText).toBe("25");
  });

  it("百分比按 lot precision 规整；非法串忽略", () => {
    const draft = apply(ethCtx, { type: "editPercent", raw: "25" });
    expect(draft.sizeText).toBe("0.1482");
    for (const invalid of ["25.5", "-1", "101"]) {
      expect(reducePositionClose(draft, { type: "editPercent", raw: invalid }, ethCtx)).toBe(draft);
    }
    const zero = reducePositionClose(draft, { type: "editPercent", raw: "0" }, ethCtx);
    expect(assessPositionClose(zero, ethCtx, LIMIT).plan.lotSize.toFixed()).toBe("0");
  });

  it("逐键键入 % 保留用户串（2 → 25），Size 跟随 lot 换算，失焦才回落投影（SIGLA-1226）", () => {
    // ETH 持仓 0.5929：2% → 0.0118、25% → 0.1482（lot 0.0001）
    const typed2 = apply(
      ethCtx,
      { type: "editPercent", raw: "" },
      { type: "editPercent", raw: "2" },
    );
    expect(typed2.percentageText).toBe("2");
    expect(typed2.sizeText).toBe("0.0118");
    const typed25 = reducePositionClose(typed2, { type: "editPercent", raw: "25" }, ethCtx);
    expect(typed25.percentageText).toBe("25");
    expect(typed25.sizeText).toBe("0.1482");
    expect(reducePositionClose(typed25, { type: "resetPercent" }, ethCtx).percentageText).toBe(
      "25",
    );
  });

  it("逐键键入 % 即便 Size 落到 0 lot 也不回弹 0；裁决 noPosition 挡提交", () => {
    // BTC 持仓 2、lot 0.001：0% → sub-lot
    const typed = apply(ctx, { type: "editPercent", raw: "" }, { type: "editPercent", raw: "0" });
    expect(typed.percentageText).toBe("0");
    const sub = apply(
      {
        ...ctx,
        market: new PerpMarket({
          coin: "BTC",
          assetIndex: 0,
          szDecimals: 0,
          maxLeverage: 10,
          onlyIsolated: false,
          isDelisted: false,
        }),
      },
      { type: "editPercent", raw: "2" },
    );
    expect(sub.percentageText).toBe("2");
  });

  it("Size 超过持仓：草稿保留原串、不夹取，裁决 reduceOnlyTooLarge", () => {
    const draft = apply(ctx, { type: "editSize", raw: "3" });
    expect(draft.sizeText).toBe("3");
    expect(draft.percentageText).toBe("100");
    const a = assessPositionClose(draft, ctx, LIMIT);
    expect(a.plan.exceedsPosition).toBe(true);
    expect(a.plan.estPnl).toBeNull();
    expect(a.verdict).toEqual({ canSubmit: false, reason: "reduceOnlyTooLarge" });
    const priced = reducePositionClose(draft, { type: "editPrice", price: "50000" }, ctx);
    expect(assessPositionClose(priced, ctx, LIMIT).verdict).toEqual({
      canSubmit: false,
      reason: "reduceOnlyTooLarge",
    });
    expect(assessPositionClose(draft, ctx, { mode: "market", mid: "50000" }).verdict).toEqual({
      canSubmit: false,
      reason: "reduceOnlyTooLarge",
    });
  });

  it("Size 恰为持仓（及 lot 内多余位）不算超量", () => {
    const a = assessPositionClose(apply(ctx, { type: "editSize", raw: "2.0009" }), ctx, LIMIT);
    expect(a.plan.exceedsPosition).toBe(false);
  });

  it("editPrice 只改限价串，草稿跨模式保留", () => {
    const draft = apply(
      ctx,
      { type: "selectPercent", percent: 50 },
      { type: "editPrice", price: "1" },
    );
    expect(draft).toEqual({ sizeText: "1", percentageText: "50", price: "1" });
  });
});

describe("positionClose editPrice 键入期接纳门", () => {
  it("BTC szDecimals=3 → 最多 2 位小数：非法串草稿不变", () => {
    const draft = apply(ctx, { type: "editPrice", price: "100.12" });
    expect(draft.price).toBe("100.12");
    for (const invalid of ["100.123", "abc", "-1", "1e3", "1.2.3"]) {
      expect(reducePositionClose(draft, { type: "editPrice", price: invalid }, ctx)).toBe(draft);
    }
  });

  it("ETH szDecimals=4 → 2 位小数：2692.6 接纳、2692.65 拒；空串 / 点 / 合法前缀放行", () => {
    const ok = apply(ethCtx, { type: "editPrice", price: "2692.6" });
    expect(ok.price).toBe("2692.6");
    expect(reducePositionClose(ok, { type: "editPrice", price: "2692.65" }, ethCtx)).toBe(ok);
    for (const raw of ["", ".", "0."]) {
      expect(reducePositionClose(ok, { type: "editPrice", price: raw }, ethCtx).price).toBe(raw);
    }
  });
});

describe("positionClose 裁决与写命令", () => {
  it("市价：命令为反向 reduceOnly 市价单，size 取 lot 对齐值", () => {
    const draft = apply(ctx, { type: "editSize", raw: "0.12345" });
    const { verdict, plan } = assessPositionClose(draft, ctx, { mode: "market", mid: "60000" });
    expect(plan.estPnl?.toFixed()).toBe("1230");
    expect(verdict).toEqual({
      canSubmit: true,
      command: {
        kind: "order",
        vars: expect.objectContaining({
          kind: "market",
          side: "sell",
          size: "0.123",
          mid: "60000",
          reduceOnly: true,
        }),
      },
    });
  });

  it("市价缺参考价 → missingPrice；sub-lot → noPosition 优先", () => {
    const full = initialPositionCloseDraft(ctx);
    expect(assessPositionClose(full, ctx, { mode: "market", mid: undefined }).verdict).toEqual({
      canSubmit: false,
      reason: "missingPrice",
    });
    const dust = apply(ctx, { type: "editSize", raw: "0.0001" });
    expect(assessPositionClose(dust, ctx, { mode: "market", mid: undefined }).verdict).toEqual({
      canSubmit: false,
      reason: "noPosition",
    });
  });

  it("部分平仓名义额 < $10 → belowMinNotional；全平 dust 放行", () => {
    const partial = apply(ctx, { type: "editSize", raw: "0.001" });
    expect(assessPositionClose(partial, ctx, { mode: "market", mid: "5000" }).verdict).toEqual({
      canSubmit: false,
      reason: "belowMinNotional",
    });
    const dustCtx: PositionCloseContext = {
      market: btc,
      position: new Position({
        coin: "BTC",
        signedSize: "0.001",
        entryPrice: "50000",
        leverage: 10,
        marginMode: "cross",
      }),
    };
    const fullDust = initialPositionCloseDraft(dustCtx);
    expect(
      assessPositionClose(fullDust, dustCtx, { mode: "market", mid: "5000" }).verdict.canSubmit,
    ).toBe(true);
  });

  it("限价：合法 tick 价 → 反向 reduceOnly GTC 限价单；estPnl 以委托价估", () => {
    const draft = apply(
      ctx,
      { type: "selectPercent", percent: 25 },
      { type: "editPrice", price: "60000" },
    );
    const { verdict, plan, priceInvalid } = assessPositionClose(draft, ctx, LIMIT);
    expect(priceInvalid).toBe(false);
    expect(plan.estPnl?.toFixed()).toBe("5000");
    expect(verdict).toEqual({
      canSubmit: true,
      command: {
        kind: "order",
        vars: expect.objectContaining({
          kind: "limit",
          side: "sell",
          size: "0.5",
          price: "60000",
          tif: "Gtc",
          reduceOnly: true,
        }),
      },
    });
  });

  // 提交门防御：绕过键入门直接构造草稿（键入门见 editPrice 接纳门用例）
  it.each(["", "0", "-5", "60000.123", "abc"])("限价 %j 不可提交（missingPrice）", (price) => {
    const draft = { ...initialPositionCloseDraft(ctx), price };
    const assessment = assessPositionClose(draft, ctx, LIMIT);
    expect(assessment.verdict).toEqual({ canSubmit: false, reason: "missingPrice" });
    expect(assessment.plan.estPnl).toBeNull();
    expect(assessment.priceInvalid).toBe(price !== "");
  });

  it("Chase：命令为 reduceOnly chase 单，estPnl 以首腿 maker 价估", () => {
    const draft = apply(ctx, { type: "selectPercent", percent: 50 });
    const { verdict, plan } = assessPositionClose(draft, ctx, chasePricing());
    expect(plan.estPnl?.toFixed()).toBe("1000");
    expect(verdict).toEqual({
      canSubmit: true,
      command: {
        kind: "chase",
        vars: expect.objectContaining({ kind: "chase", side: "sell", size: "1", reduceOnly: true }),
      },
    });
  });

  it("Chase 无首腿价 → missingPrice（不回落限价串估 PnL）；边界非法 → chaseBoundaryInvalid", () => {
    const draft = apply(ctx, { type: "editPrice", price: "60000" });
    const noPrice = assessPositionClose(draft, ctx, chasePricing({ currentPrice: null }));
    expect(noPrice.verdict).toEqual({ canSubmit: false, reason: "missingPrice" });
    expect(noPrice.plan.estPnl).toBeNull();
    const invalid = chasePricing({
      boundary: { boundaryPrice: null, distanceExceeded: true, valid: false },
    });
    expect(assessPositionClose(draft, ctx, invalid).verdict).toEqual({
      canSubmit: false,
      reason: "chaseBoundaryInvalid",
    });
  });

  it("Chase 同币同向已有活跃会话 → assessChaseStart 的 blocker", () => {
    const pricing = chasePricing();
    const busy = { ...pricing, hasActiveFor: () => true } as PositionClosePricing;
    const { verdict } = assessPositionClose(initialPositionCloseDraft(ctx), ctx, busy);
    expect(verdict.canSubmit).toBe(false);
  });
  it("Trailing：命令为反向 reduceOnly trailingStop 单，未勾激活价恒 null；estPnl 以 mark 估", () => {
    const draft = apply(ctx, { type: "selectPercent", percent: 50 });
    const pricing: PositionClosePricing = {
      mode: "trailing",
      mark: "51000",
      trailing: {
        retracement: "20",
        retracementUnit: "percent",
        activationEnabled: false,
        activationPrice: "52000",
      },
    };
    const { verdict, plan } = assessPositionClose(draft, ctx, pricing);
    expect(plan.estPnl?.toFixed()).toBe("1000");
    expect(verdict).toEqual({
      canSubmit: true,
      command: {
        kind: "order",
        vars: expect.objectContaining({
          kind: "trailingStop",
          side: "sell",
          size: "1",
          reduceOnly: true,
          retracement: { kind: "percent", percent: "20" },
          activationPrice: null,
        }),
      },
    });
  });

  it("Trailing 回撤缺失 / 非法、激活价缺失给各自 blocker", () => {
    const draft = initialPositionCloseDraft(ctx);
    const trailing = {
      retracement: "",
      retracementUnit: "percent" as const,
      activationEnabled: false,
      activationPrice: "",
    };
    const verdictOf = (t: typeof trailing) =>
      assessPositionClose(draft, ctx, { mode: "trailing", mark: "51000", trailing: t }).verdict;
    expect(verdictOf(trailing)).toEqual({
      canSubmit: false,
      reason: "missingTrailingRetracement",
    });
    expect(verdictOf({ ...trailing, retracement: "-1" })).toEqual({
      canSubmit: false,
      reason: "invalidTrailingRetracement",
    });
    expect(verdictOf({ ...trailing, retracement: "20", activationEnabled: true })).toEqual({
      canSubmit: false,
      reason: "missingTrailingActivationPrice",
    });
  });
});

describe("isPositionCloseLanded", () => {
  it("回执受理（平仓单被受理 / Chase 已启动）才算落地", () => {
    const receipt = { tone: "success", params: {} } as const;
    expect(
      isPositionCloseLanded({
        ...receipt,
        status: "accepted",
        finality: "filled",
        code: "close.filled",
      }),
    ).toBe(true);
    expect(
      isPositionCloseLanded({
        ...receipt,
        status: "accepted",
        finality: "working",
        code: "chase.placed",
      }),
    ).toBe(true);
    expect(
      isPositionCloseLanded({ ...receipt, status: "rejected", finality: "failed", code: "error" }),
    ).toBe(false);
    expect(
      isPositionCloseLanded({
        ...receipt,
        status: "notSent",
        finality: "failed",
        code: "submission.offline",
      }),
    ).toBe(false);
    expect(
      isPositionCloseLanded({
        ...receipt,
        status: "unknown",
        finality: "failed",
        code: "submission.unknown",
      }),
    ).toBe(false);
  });
});
