import { describe, expect, test } from "vitest";

import { safeBN } from "@sigla/shared-kernel";

import { PerpMarket, type PerpMarketFields } from "../entities/PerpMarket";
import {
  computeScaleLadder,
  resolveScaleReferencePrice,
  resolveScaleTotalSizeFromValue,
  SCALE_MIN_ORDERS,
} from "./scaleLadder";

function makeMarket(overrides: Partial<PerpMarketFields> = {}): PerpMarket {
  return new PerpMarket({
    coin: "ETH",
    assetIndex: 1,
    szDecimals: 4,
    maxLeverage: 25,
    onlyIsolated: false,
    isDelisted: false,
    ...overrides,
  });
}

const market = makeMarket();

describe("resolveScaleTotalSizeFromValue", () => {
  test("官方 ETH fixture：Value 90 → canonical 0.0384，children 为 0.0051…0.0102 且总额 89.4525", () => {
    const input = {
      side: "buy" as const,
      startPrice: "2400",
      endPrice: "2300",
      totalOrders: "5",
      sizeSkew: "2",
      totalValue: "90",
    };
    const totalSize = resolveScaleTotalSizeFromValue(input, market);
    const ladder = computeScaleLadder({ ...input, totalSize: totalSize.toFixed() }, market);

    expect(totalSize.toFixed()).toBe("0.0384");
    expect(ladder.suborders.map(({ size }) => size.toFixed())).toEqual([
      "0.0051",
      "0.0064",
      "0.0076",
      "0.0089",
      "0.0102",
    ]);
    expect(ladder.totalNotional.toFixed(4)).toBe("89.4525");
  });

  test.each([
    {
      label: "区间上行且 skew=2",
      side: "buy",
      startPrice: "2300",
      endPrice: "2400",
      sizeSkew: "2",
      expectedTotalSize: "0.0381",
      expectedNotional: "89.1475",
    },
    {
      label: "区间下行且 skew=1",
      side: "buy",
      startPrice: "2400",
      endPrice: "2300",
      sizeSkew: "1",
      expectedTotalSize: "0.0382",
      expectedNotional: "89.3000",
    },
    {
      label: "Start=End 且 skew=2",
      side: "buy",
      startPrice: "1800",
      endPrice: "1800",
      sizeSkew: "2",
      expectedTotalSize: "0.05",
      expectedNotional: "89.6400",
    },
  ])("$label：按各腿价格求解且 lot floor 后不超预算", (fixture) => {
    const input = {
      side: "buy" as const,
      startPrice: fixture.startPrice,
      endPrice: fixture.endPrice,
      totalOrders: "5",
      sizeSkew: fixture.sizeSkew,
      totalValue: "90",
    };
    const totalSize = resolveScaleTotalSizeFromValue(input, market);
    const ladder = computeScaleLadder({ ...input, totalSize: totalSize.toFixed() }, market);

    expect(totalSize.toFixed()).toBe(fixture.expectedTotalSize);
    expect(ladder.totalNotional.toFixed(4)).toBe(fixture.expectedNotional);
    expect(ladder.totalNotional.lte(input.totalValue)).toBe(true);
  });

  test("szDecimals=3 时 canonical total 与逐腿数量均按更粗 lot floor，且总额不超预算", () => {
    const coarseMarket = makeMarket({ szDecimals: 3 });
    const input = {
      side: "buy" as const,
      startPrice: "2400",
      endPrice: "2300",
      totalOrders: "5",
      sizeSkew: "2",
      totalValue: "90",
    };
    const totalSize = resolveScaleTotalSizeFromValue(input, coarseMarket);
    const ladder = computeScaleLadder({ ...input, totalSize: totalSize.toFixed() }, coarseMarket);

    expect(totalSize.toFixed()).toBe("0.038");
    expect(ladder.suborders.map(({ size }) => size.toFixed())).toEqual([
      "0.005",
      "0.006",
      "0.007",
      "0.008",
      "0.01",
    ]);
    expect(ladder.totalNotional.toFixed(4)).toBe("84.3000");
    expect(ladder.totalNotional.lte(input.totalValue)).toBe(true);
  });
});

describe("computeScaleLadder — 价格阶梯", () => {
  test("均匀步进：start=2000 end=1000 N=5 → step=-250、端点含 start/end", () => {
    const l = computeScaleLadder(
      {
        side: "buy",
        startPrice: "2000",
        endPrice: "1000",
        totalOrders: "5",
        sizeSkew: "1",
        totalSize: "10",
      },
      market,
    );
    expect(l.valid).toBe(true);
    expect(l.numberOfOrders).toBe(5);
    expect(l.priceStep.toString()).toBe("-250");
    expect(l.suborders.map((s) => s.price.toString())).toEqual([
      "2000",
      "1750",
      "1500",
      "1250",
      "1000",
    ]);
  });

  test("end>start：阶梯上行，step 正", () => {
    const l = computeScaleLadder(
      {
        side: "buy",
        startPrice: "1000",
        endPrice: "2000",
        totalOrders: "3",
        sizeSkew: "1",
        totalSize: "6",
      },
      market,
    );
    expect(l.priceStep.toString()).toBe("500");
    expect(l.suborders.map((s) => s.price.toString())).toEqual(["1000", "1500", "2000"]);
  });

  // 逐腿舍入口径 = side-aware「协议量化」门（ADR-0134 决策 1）：buy 向下、sell 向上，
  // 两向都让规整不损害用户。同一条阶梯 2500→2501 / N=5 / 0.5 ETH 下的方向锁：
  // 中间腿裸值 2500.25 / 2500.5 / 2500.75，ETH 5 sig figs 只留 1 位小数。
  // ⚠️ 官方前端在同输入下印 1250.26（就近舍入，HL testnet 实读 2026-09-17）——与 sell 侧巧合
  // 同值、与 buy 侧差 0.02。写路径方向不以官方前端为判官（ADR-0134「被否决的方案」）。
  test("方向锁 buy：2500→2501 铺 5 单，中间腿向下取 ⇒ 订单价值 1250.24（不比意图贵）", () => {
    const l = computeScaleLadder(
      {
        side: "buy",
        startPrice: "2500",
        endPrice: "2501",
        totalOrders: "5",
        sizeSkew: "1",
        totalSize: "0.5",
      },
      market,
    );
    expect(l.valid).toBe(true);
    expect(l.suborders.map((s) => s.price.toFixed())).toEqual([
      "2500",
      "2500.2",
      "2500.5",
      "2500.7",
      "2501",
    ]);
    expect(l.totalNotional.toFixed(2)).toBe("1250.24");
  });

  test("方向锁 sell：同一条阶梯中间腿向上取 ⇒ 订单价值 1250.26（不比意图便宜）", () => {
    const l = computeScaleLadder(
      {
        side: "sell",
        startPrice: "2500",
        endPrice: "2501",
        totalOrders: "5",
        sizeSkew: "1",
        totalSize: "0.5",
      },
      market,
    );
    expect(l.suborders.map((s) => s.price.toFixed())).toEqual([
      "2500",
      "2500.3",
      "2500.5",
      "2500.8",
      "2501",
    ]);
    expect(l.totalNotional.toFixed(2)).toBe("1250.26");
  });

  test("端点锚定回归：2500→2600 铺 4 单，末腿严格 2600（步长 100/3 的残差曾让它变 2599.9）", () => {
    const l = computeScaleLadder(
      {
        side: "buy",
        startPrice: "2500",
        endPrice: "2600",
        totalOrders: "4",
        sizeSkew: "1",
        totalSize: "0.4",
      },
      market,
    );
    expect(l.suborders.map((s) => s.price.toFixed())).toEqual(["2500", "2533.3", "2566.6", "2600"]);
    expect(l.suborders.at(-1)?.price.toFixed()).toBe("2600");
    // buy 侧中间腿向下取（2566.66… → 2566.6），总名义额较就近舍入低 0.01——方向对用户有利。
    expect(l.totalNotional.toFixed(2)).toBe("1019.99");
  });
});

describe("computeScaleLadder — Size Skew 数量分配", () => {
  test("skew=1 全等分（此分支确定正确）：N=5 总量 10 → 各 2", () => {
    const l = computeScaleLadder(
      {
        side: "buy",
        startPrice: "2000",
        endPrice: "1000",
        totalOrders: "5",
        sizeSkew: "1",
        totalSize: "10",
      },
      market,
    );
    expect(l.suborders.map((s) => s.size.toString())).toEqual(["2", "2", "2", "2", "2"]);
  });

  // skew≠1 = 线性插值（末/首比 = skew），✅ 已 testnet 实测核对（SKEW-SPIKE.md FINDINGS）：
  // 官方 N=3/skew=2/总量 0.06 实挂 = 0.0133/0.02/0.0266，与本公式逐位一致。
  test("skew=2 线性插值：N=3 总量 12 → 末单约为首单 2 倍，Σ=总量", () => {
    const l = computeScaleLadder(
      {
        side: "buy",
        startPrice: "1000",
        endPrice: "2000",
        totalOrders: "3",
        sizeSkew: "2",
        totalSize: "12",
      },
      market,
    );
    const sizes = l.suborders.map((s) => s.size.toFixed(4));
    // weights 1 / 1.5 / 2，Σ=4.5：12·{1,1.5,2}/4.5 = 2.6666 / 4 / 5.3333
    expect(sizes).toEqual(["2.6666", "4.0000", "5.3333"]);
    // 末/首比 ≈ skew=2
    const ratio = l.suborders[2]!.size.div(l.suborders[0]!.size);
    expect(ratio.toFixed(2)).toBe("2.00");
  });

  // 🔒 testnet ground-truth 回归锁（2026-06-20，SKEW-SPIKE.md FINDINGS）：官方实挂的精确三元组。
  // N=3/skew=2/总量 0.06、ETH szDecimals=4 → floor-to-lot 后官方 openOrders = 0.0133/0.02/0.0266
  // （0.026666… floor 到 0.0266，非四舍五入 0.0267；总量因 floor 收缩成 0.0599）。
  test("skew=2 testnet 实测：N=3 总量 0.06 → 0.0133/0.02/0.0266（floor-to-lot 镜像官方）", () => {
    const l = computeScaleLadder(
      {
        side: "buy",
        startPrice: "2500",
        endPrice: "3000",
        totalOrders: "3",
        sizeSkew: "2",
        totalSize: "0.06",
      },
      market,
    );
    expect(l.suborders.map((s) => s.price.toString())).toEqual(["2500", "2750", "3000"]);
    expect(l.suborders.map((s) => s.size.toString())).toEqual(["0.0133", "0.02", "0.0266"]);
  });

  test("官方摘要 worked example：逐腿舍入真值总额 89.2225", () => {
    const l = computeScaleLadder(
      {
        side: "buy",
        startPrice: "1850",
        endPrice: "1750",
        totalOrders: "5",
        sizeSkew: "2",
        totalSize: "0.05",
      },
      market,
    );

    expect(l.totalNotional.toFixed(4)).toBe("89.2225");
  });

  test("Base Size 0.05 回归：2400→2300 / N=5 / skew=2 保持总名义额 116.61", () => {
    const ladder = computeScaleLadder(
      {
        side: "buy",
        startPrice: "2400",
        endPrice: "2300",
        totalOrders: "5",
        sizeSkew: "2",
        totalSize: "0.05",
      },
      market,
    );

    expect(ladder.suborders.map(({ size }) => size.toFixed())).toEqual([
      "0.0066",
      "0.0083",
      "0.01",
      "0.0116",
      "0.0133",
    ]);
    expect(ladder.totalNotional.toFixed(2)).toBe("116.61");
  });

  // 🔒 SIGLA-495 对拍锁（2026-08-31 mobile parity 审计的原始输入）：BTC 0.0004 / 90k→91k / N=2 /
  // skew=1。逐腿真值 = 两腿各 0.00020，总名义额 36.20。反例钉在同一处：
  // 按当时 mark 78,525 估值只会得到 31.41——阶梯口径与 mark 口径必须永远分得开。
  test("SIGLA-495 对拍：BTC 0.0004 / 90k→91k / N=2 / skew=1 → 两腿各 0.00020、36.20", () => {
    const btc = makeMarket({ coin: "BTC", szDecimals: 5, maxLeverage: 40 });
    const ladder = computeScaleLadder(
      {
        side: "buy",
        startPrice: "90000",
        endPrice: "91000",
        totalOrders: "2",
        sizeSkew: "1",
        totalSize: "0.0004",
      },
      btc,
    );

    expect(ladder.valid).toBe(true);
    expect(ladder.numberOfOrders).toBe(2);
    expect(ladder.priceStep.toFixed()).toBe("1000");
    expect(ladder.suborders.map(({ price }) => price.toFixed())).toEqual(["90000", "91000"]);
    expect(ladder.suborders.map(({ size }) => size.toFixed(5))).toEqual(["0.00020", "0.00020"]);
    expect(ladder.totalNotional.toFixed(2)).toBe("36.20");

    // 反例：mark 口径（size × mark）就是票面记录的错值，绝不能与阶梯口径重合。
    const markNotional = safeBN("0.0004").times("78525");
    expect(markNotional.toFixed(2)).toBe("31.41");
    expect(ladder.totalNotional.toFixed(2)).not.toBe(markNotional.toFixed(2));
  });

  test("浮点漂移回归：2311 × 0.1 的逐腿累加保持精确十进制", () => {
    const l = computeScaleLadder(
      {
        side: "buy",
        startPrice: "2311",
        endPrice: "2311",
        totalOrders: "2",
        sizeSkew: "1",
        totalSize: "0.2",
      },
      market,
    );

    expect(l.totalNotional.toFixed()).toBe("462.2");
    expect(l.totalNotional.toFixed()).not.toBe("462.20000000000005");
  });
});

describe("computeScaleLadder — 结构校验", () => {
  test("N<2 退化（N=1）→ valid=false、各派生归零", () => {
    const l = computeScaleLadder(
      {
        side: "buy",
        startPrice: "1000",
        endPrice: "2000",
        totalOrders: "1",
        sizeSkew: "1",
        totalSize: "10",
      },
      market,
    );
    expect(SCALE_MIN_ORDERS).toBe(2);
    expect(l.valid).toBe(false);
    expect(l.numberOfOrders).toBe(0);
    expect(l.suborders).toHaveLength(0);
    expect(l.totalNotional.toFixed()).toBe("0");
  });

  test("同价端点沿用 skew 分布：step=0、5 张子单皆 @1800、总价值 89.64 USDC", () => {
    const l = computeScaleLadder(
      {
        side: "buy",
        startPrice: "1800",
        endPrice: "1800",
        totalOrders: "5",
        sizeSkew: "2",
        totalSize: "0.05",
      },
      market,
    );
    expect(l.valid).toBe(true);
    expect(l.numberOfOrders).toBe(5);
    expect(l.priceStep.toString()).toBe("0");
    expect(l.suborders.map((suborder) => suborder.price.toString())).toEqual([
      "1800",
      "1800",
      "1800",
      "1800",
      "1800",
    ]);
    expect(l.suborders.at(0)?.size.toString()).toBe("0.0066");
    expect(l.suborders.at(-1)?.size.toString()).toBe("0.0133");
    const totalValue = l.suborders.reduce(
      (sum, suborder) => sum.plus(suborder.price.times(suborder.size)),
      l.priceStep,
    );
    expect(totalValue.toFixed(2)).toBe("89.64");
  });

  test("总量空 / 端点 / 子单数任一缺失 → valid=false", () => {
    expect(
      computeScaleLadder(
        {
          side: "buy",
          startPrice: "",
          endPrice: "1000",
          totalOrders: "5",
          sizeSkew: "1",
          totalSize: "10",
        },
        market,
      ).valid,
    ).toBe(false);
    expect(
      computeScaleLadder(
        {
          side: "buy",
          startPrice: "2000",
          endPrice: "1000",
          totalOrders: "5",
          sizeSkew: "1",
          totalSize: "",
        },
        market,
      ).valid,
    ).toBe(false);
  });

  test.each(["0", "", "-1", "not-a-number"])(
    "skew=%s 无效 → valid=false 且归因 sizeSkew",
    (sizeSkew) => {
      const l = computeScaleLadder(
        {
          side: "buy",
          startPrice: "2000",
          endPrice: "1000",
          totalOrders: "5",
          sizeSkew,
          totalSize: "10",
        },
        market,
      );
      expect(l.valid).toBe(false);
      expect(l.invalidFields).toContain("sizeSkew");
    },
  );

  test.each(["0", "-1", "1800.01"])("start=%s 非正或超 tick 精度 → 归因 range", (startPrice) => {
    const l = computeScaleLadder(
      {
        side: "buy",
        startPrice,
        endPrice: "1000",
        totalOrders: "5",
        sizeSkew: "1",
        totalSize: "10",
      },
      market,
    );
    expect(l.valid).toBe(false);
    expect(l.invalidFields).toContain("range");
  });
});

describe("computeScaleLadder — min-notional 标记", () => {
  test("子单 < $10：belowMinNotional=true，结构本身仍 valid", () => {
    // 价 1~2、每单 1 ETH → notional 1~2 USDC < $10。
    const l = computeScaleLadder(
      {
        side: "buy",
        startPrice: "1",
        endPrice: "2",
        totalOrders: "2",
        sizeSkew: "1",
        totalSize: "2",
      },
      market,
    );
    expect(l.valid).toBe(true);
    expect(l.belowMinNotional).toBe(true);
  });

  test("子单 ≥ $10：belowMinNotional=false", () => {
    const l = computeScaleLadder(
      {
        side: "buy",
        startPrice: "2000",
        endPrice: "1000",
        totalOrders: "5",
        sizeSkew: "1",
        totalSize: "10",
      },
      market,
    );
    expect(l.belowMinNotional).toBe(false);
  });

  test("腿量被 lot 截成 0：belowMinNotional=true（不再显示 0.00 阶梯却无 blocker，SIGLA-1127）", () => {
    // SOL szDecimals=2：总量 1 / N=100 → 每腿 0.01，lot 内；szDecimals=0 的 1 / 100 → 每腿 0.01 截成 0。
    const zeroLot = makeMarket({ coin: "SOL", szDecimals: 0 });
    const l = computeScaleLadder(
      {
        side: "buy",
        startPrice: "112.8",
        endPrice: "110.5",
        totalOrders: "100",
        sizeSkew: "1",
        totalSize: "1",
      },
      zeroLot,
    );
    expect(l.valid).toBe(true);
    expect(l.suborders.every(({ size }) => size.isZero())).toBe(true);
    expect(l.belowMinNotional).toBe(true);
  });
});

describe("computeScaleLadder — 上限（SIGLA-1127）", () => {
  const base = {
    side: "buy" as const,
    startPrice: "2000",
    endPrice: "1000",
    totalOrders: "5",
    sizeSkew: "1",
    totalSize: "10",
  };

  test("N=100 合法，N>100 判 orders 非法且不分配数组", () => {
    expect(computeScaleLadder({ ...base, totalOrders: "100" }, market).valid).toBe(true);
    for (const totalOrders of ["101", "1000", "999999999999999999999999"]) {
      const l = computeScaleLadder({ ...base, totalOrders }, market);
      expect(l.valid).toBe(false);
      expect(l.invalidFields).toContain("orders");
      expect(l.suborders).toEqual([]);
    }
  });

  test("skew=100 合法，skew>100 判 sizeSkew 非法", () => {
    expect(computeScaleLadder({ ...base, sizeSkew: "100" }, market).valid).toBe(true);
    const l = computeScaleLadder({ ...base, sizeSkew: "100.01" }, market);
    expect(l.valid).toBe(false);
    expect(l.invalidFields).toContain("sizeSkew");
  });
});

describe("resolveScaleReferencePrice", () => {
  const base = {
    side: "buy" as const,
    startPrice: "2400",
    endPrice: "2300",
    totalOrders: "5",
    sizeSkew: "1",
  };

  test("skew=1 → 等权，均价 = 首末腿中点", () => {
    expect(resolveScaleReferencePrice(base, market)?.toFixed()).toBe("2350");
  });

  test("skew=2 → 权重向末腿倾斜，均价落在末腿一侧", () => {
    // 价 2400/2375/2350/2325/2300，权 1/1.25/1.5/1.75/2（Σ7.5）→ 17550/7.5 = 2340.?
    const ref = resolveScaleReferencePrice({ ...base, sizeSkew: "2" }, market);
    expect(ref?.toFixed()).toBe(
      safeBN(2400 + 2375 * 1.25 + 2350 * 1.5 + 2325 * 1.75 + 2300 * 2)
        .div(7.5)
        .toFixed(),
    );
    expect(ref?.lt(2350)).toBe(true);
  });

  test.each([
    { name: "N<2", patch: { totalOrders: "1" } },
    { name: "端点非法", patch: { endPrice: "0" } },
    { name: "skew≤0", patch: { sizeSkew: "0" } },
  ])("阶梯结构非法（$name）→ null", ({ patch }) => {
    expect(resolveScaleReferencePrice({ ...base, ...patch }, market)).toBeNull();
  });
});
