import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { projectPositionsSummary } from "../domain/calculators/order/positionsSummary";
import {
  PredictionPosition,
  type PredictionPositionFields,
} from "../domain/entities/PredictionPosition";
import { projectPredictionPortfolio } from "./projectPredictionPortfolio";

/** 建一行持仓；只给聚合关心的量，其余走中性兜底。 */
function position(fields: Partial<PredictionPositionFields> = {}): PredictionPosition {
  return new PredictionPosition({
    asset: "0x1",
    conditionId: "0xc",
    size: 0,
    avgPrice: 0,
    initialValue: 0,
    currentValue: 0,
    cashPnl: 0,
    percentPnl: 0,
    totalBought: 0,
    realizedPnl: 0,
    curPrice: 0,
    redeemable: false,
    title: "",
    icon: null,
    eventSlug: null,
    outcome: "",
    ...fields,
  });
}

describe("projectPositionsSummary", () => {
  it("三个数各自 Σ（市值 / 未实现 / 已实现）", () => {
    const summary = projectPositionsSummary([
      position({ currentValue: 100.5, cashPnl: 10.25, realizedPnl: 3.5, initialValue: 90.25 }),
      position({ currentValue: 200.25, cashPnl: -5.75, realizedPnl: 1.5, initialValue: 206 }),
    ]);
    expect(summary.positionValue.toString()).toBe("300.75");
    expect(summary.unrealizedPnl.toString()).toBe("4.5");
    expect(summary.realizedPnl.toString()).toBe("5");
  });

  it("🔴 % 口径 = Σ cashPnl ÷ Σ initialValue × 100，**不是**行内 percentPnl 的平均", () => {
    // 两行的行内 percentPnl 分别是 -100%（$1 亏光）和 +1%（$1000 赚 $10）。
    // 取平均 → -49.5%（荒谬：等权了 $1 和 $1000）；正确口径 → (−1+10)/1001×100 = +0.899…%
    const summary = projectPositionsSummary([
      position({ initialValue: 1, cashPnl: -1, percentPnl: -100 }),
      position({ initialValue: 1000, cashPnl: 10, percentPnl: 1 }),
    ]);
    expect(summary.unrealizedPnlPercent!.toFixed(4)).toBe("0.8991");
    // 反证：绝不是行内比率的算术平均。
    expect(summary.unrealizedPnlPercent!.toFixed(1)).not.toBe("-49.5");
  });

  it("% 是百分数单位（与行内 percentPnl 同单位，下游不许再 ×100）", () => {
    // Σ cashPnl 10 ÷ Σ initialValue 1000 = 0.01 ⇒ 卡上该显 1%，故投影出的数就是 1（不是 0.01）。
    const summary = projectPositionsSummary([position({ initialValue: 1000, cashPnl: 10 })]);
    expect(summary.unrealizedPnlPercent!.toString()).toBe("1");
  });

  it("空集不炸：三个数为 0，% 为 null（不是 NaN / Infinity / 0）", () => {
    const summary = projectPositionsSummary([]);
    expect(summary.positionValue.isZero()).toBe(true);
    expect(summary.unrealizedPnl.isZero()).toBe(true);
    expect(summary.realizedPnl.isZero()).toBe(true);
    // 「没有比率」≠「比率是 0」——渲 0% 是编造。
    expect(summary.unrealizedPnlPercent).toBeNull();
  });

  it("Σ initialValue = 0 但有盈亏 → % 为 null（守 x ÷ 0 = Infinity 泄漏到 UI）", () => {
    const summary = projectPositionsSummary([position({ initialValue: 0, cashPnl: 5 })]);
    expect(summary.unrealizedPnlPercent).toBeNull();
    expect(summary.unrealizedPnl.toString()).toBe("5");
  });

  it("Σ 用 BigNumber 累加（不经 float，0.1+0.2 不漂）", () => {
    const summary = projectPositionsSummary([
      position({ currentValue: 0.1 }),
      position({ currentValue: 0.2 }),
    ]);
    expect(summary.positionValue.toString()).toBe("0.3");
  });

  it("含已结算（redeemable）行：照常计入——那是用户真实的钱", () => {
    const summary = projectPositionsSummary([
      position({ currentValue: 50, cashPnl: 5, initialValue: 45 }),
      // 输家侧 redeemable：市值 0、全额亏光——不得被滤掉（滤掉 = 仓位凭空消失）。
      position({ currentValue: 0, cashPnl: -70.4573, initialValue: 70.4573, redeemable: true }),
    ]);
    expect(summary.positionValue.toString()).toBe("50");
    expect(summary.unrealizedPnl.toString()).toBe("-65.4573");
  });
});

describe("projectPredictionPortfolio", () => {
  it("持仓市值 + 现金", () => {
    const total = projectPredictionPortfolio({
      positionValue: new BigNumber("24.5"),
      cash: new BigNumber("18.25"),
    });
    expect(total?.toString()).toBe("42.75");
  });

  it("BigNumber 相加不经 float（0.1+0.2 不漂）", () => {
    const total = projectPredictionPortfolio({
      positionValue: new BigNumber("0.1"),
      cash: new BigNumber("0.2"),
    });
    expect(total?.toString()).toBe("0.3");
  });

  /*
   * 🔴 本条是这个函数存在的**理由本身**：合计是两个异源量之和（Data API 持仓 + 链上 pUSD），
   * 任一没到就没有合计。回落成 `positionValue` = 拿持仓市值冒充「我一共有多少」——
   * 而且它在有现金的账户上**看起来完全正常**（只是数偏小），没有任何一层会报错。
   */
  it("现金未知 → null（**不**回落成 positionValue）", () => {
    expect(
      projectPredictionPortfolio({ positionValue: new BigNumber("24.5"), cash: null }),
    ).toBeNull();
  });

  /*
   * 🔴 与上一条**必须对称**：`usePredictionPositions` 取数失败时返 `query.data ?? []`
   * ⇒ `positionValue` 是真的 `BigNumber(0)`、`isLoading` 也已 false。只防现金那一侧的话，
   * 持仓挂了会让合计静默等于现金——同型失败，只是镜像（code-review 抓出来的）。
   */
  it("持仓未知 → null（**不**回落成 cash）", () => {
    expect(
      projectPredictionPortfolio({ positionValue: null, cash: new BigNumber("18.25") }),
    ).toBeNull();
  });

  it("两侧都未知 → null", () => {
    expect(projectPredictionPortfolio({ positionValue: null, cash: null })).toBeNull();
  });

  it("持仓为 0 是真值不是缺失（空仓账户）——照常参与相加", () => {
    const total = projectPredictionPortfolio({
      positionValue: new BigNumber(0),
      cash: new BigNumber("18.25"),
    });
    expect(total?.toString()).toBe("18.25");
  });

  it("现金为 0 是真值不是缺失——照常参与相加", () => {
    const total = projectPredictionPortfolio({
      positionValue: new BigNumber("24.5"),
      cash: new BigNumber(0),
    });
    expect(total?.toString()).toBe("24.5");
  });
});
