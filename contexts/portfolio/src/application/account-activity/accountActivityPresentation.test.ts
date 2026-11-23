import { describe, expect, it } from "vitest";

import { OutcomeFill, OutcomeHistoricalOrder, OutcomeMarket } from "@sigla/outcome/testing";
import { Fill, fundingEventFromDto, HistoricalOrder, PerpMarket } from "@sigla/perps/testing";
import { SpotFill, SpotHistoricalOrder, SpotMarket } from "@sigla/spot/testing";

import {
  accountOrderFormat,
  presentAccountFillRow,
  presentAccountFundingRow,
  presentAccountHistoricalOrderRow,
  presentAccountOrderStatus,
} from "./accountActivityPresentation";
import type {
  AccountFillRow,
  AccountFundingRow,
  AccountHistoricalOrderRow,
} from "./accountActivityRows";

/** 时间列跟随应用 locale（SIGLA-656 固定档退役后不再有「不传 locale」这一档）。 */
const LOCALE = "en-US";

const SOL = new PerpMarket({
  coin: "SOL",
  assetIndex: 5,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});
const BTC = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});
const ETH_SPOT = new SpotMarket({
  name: "ETH",
  tokenIdx: 4,
  assetIndex: 1,
  wsCoin: "@1",
  szDecimals: 4,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0xabc",
  isCanonical: false,
  isStrict: true,
});
const OUTCOME = new OutcomeMarket({
  outcomeId: 7003,
  name: "Yes",
  questionName: "Will it ship?",
  quoteToken: "USDC",
  szDecimals: 2,
  minNotional: 1,
});

function perpFillRow(
  overrides: Partial<ConstructorParameters<typeof Fill>[0]> = {},
): AccountFillRow {
  return {
    type: "perps",
    side: "buy",
    role: "taker",
    marketKey: "perp:SOL",
    marketLabel: SOL.displayName,
    market: SOL,
    fill: new Fill({
      oid: 1,
      tid: 11,
      coin: "SOL",
      side: "buy",
      price: "180.25",
      size: "1.2",
      timestamp: 1_770_000_000_000,
      crossed: true,
      dir: "Open Long",
      fee: "0.0009",
      closedPnl: "0",
      hash: "0x1",
      ...overrides,
    }),
  };
}

const SPOT_FILL_ROW: AccountFillRow = {
  type: "spot",
  side: "sell",
  role: "maker",
  marketKey: "spot:@1",
  marketLabel: ETH_SPOT.displayName,
  market: ETH_SPOT,
  fill: new SpotFill({
    oid: 2,
    tid: 22,
    coin: "@1",
    side: "sell",
    price: "3000.5",
    size: "0.25",
    timestamp: 1_770_000_100_000,
    crossed: false,
    dir: "Sell",
    fee: "0.5",
    feeToken: "USDC",
    closedPnl: "0",
    hash: "0x2",
  }),
};

const OUTCOME_FILL_ROW: AccountFillRow = {
  type: "outcomes",
  side: "buy",
  role: "taker",
  marketKey: "outcome:7003",
  marketLabel: "Will it ship? · Yes",
  market: OUTCOME,
  outcomeUnit: "Yes",
  fill: new OutcomeFill({
    oid: 3,
    tid: 33,
    coin: "#70030",
    side: "buy",
    price: "0.62",
    size: "10",
    timestamp: 1_770_000_200_000,
    crossed: true,
    dir: "Buy",
    fee: "0.01",
    feeToken: "USDC",
    closedPnl: "0",
    hash: "0x3",
  }),
};

describe("spot token 单位走 Spot Token Display Name（SIGLA-1021，ADR-0167）", () => {
  // testnet ACDD/TZERO：官方 Trade / Order History 印 `ACDD/USDT`，数量 / 报价 / 手续费单位同改。
  const ACDD_TZERO = new SpotMarket({
    name: "ACDD",
    tokenIdx: 1300,
    assetIndex: 1115,
    wsCoin: "@1115",
    szDecimals: 2,
    quote: "TZERO",
    quoteTokenIdx: 1204,
    tokenId: "0xacdd",
    isCanonical: false,
    isStrict: false,
    baseDisplayName: "ACDD",
    quoteDisplayName: "USDT",
  });

  it("成交行：数量单位 base 显示名、成交额与手续费单位 quote 显示名", () => {
    const row = presentAccountFillRow(
      {
        ...SPOT_FILL_ROW,
        marketLabel: ACDD_TZERO.displayName,
        market: ACDD_TZERO,
        fill: new SpotFill({
          oid: 9,
          tid: 99,
          coin: "@1115",
          side: "sell",
          price: "2",
          size: "5",
          timestamp: 1_770_000_100_000,
          crossed: true,
          dir: "Sell",
          fee: "0.01",
          feeToken: "TZERO",
          closedPnl: "0",
          hash: "0x9",
        }),
      },
      LOCALE,
    );

    expect(row).toMatchObject({
      coin: "ACDD",
      market: "ACDD/USDT",
      quoteAsset: "USDT",
      feeAsset: "USDT",
      tradeValue: "10.00 USDT",
      fee: "0.0100 USDT",
    });
  });
});

describe("成交行展示投影（跨 Perps / Spot / Outcomes）", () => {
  it("perps 行按市场精度格式化，报价与手续费单位恒 USDC", () => {
    const row = presentAccountFillRow(perpFillRow(), LOCALE);

    expect(row).toMatchObject({
      coin: "SOL",
      market: "SOL-USDC",
      direction: "Open Long",
      directionSide: "long",
      role: "taker",
      size: "1.20 SOL",
      fee: "0.0009 USDC",
      // netClosedPnl = closedPnl - totalFee（domain 已发布的净额），投影不重算。
      closedPnl: "-0.0009 USDC",
      closedPnlTone: "down",
    });
  });

  it("手续费保留 4 位：HL 的手续费常在 1e-3 量级，2 位会把真实费用抹成 0.00", () => {
    expect(presentAccountFillRow(perpFillRow({ fee: "0.0004" }), LOCALE).fee).toBe("0.0004 USDC");
  });

  it("spot 行的数量单位取 base token、手续费单位取成交自带的 feeToken", () => {
    const row = presentAccountFillRow(SPOT_FILL_ROW, LOCALE);

    expect(row).toMatchObject({
      coin: "ETH",
      market: "ETH/USDC",
      role: "maker",
      size: "0.2500 ETH",
      // SIGLA-736：spot 成交额改走「镜像权威值」门（HALF_UP），与 perps 同口径——
      // 权威源同是 HL 官方前端（`docs/spikes/hl-display-rounding/FINDINGS.md`），
      // 旧实现的 FLOOR 在半位样本上恒偏小一分。
      tradeValue: "750.13 USDC",
      fee: "0.5000 USDC",
    });
  });

  // SIGLA-1242：spot 买单 fee 以 base 计价，Closed PNL 须按成交价折 quote，Fee 按 base weiDecimals 印。
  it("spot 买单 fee 以 base 计价：Closed PNL 折 quote，Fee 按 base weiDecimals（PURR 5 位）", () => {
    const purr = new SpotMarket({
      name: "PURR",
      tokenIdx: 1,
      assetIndex: 0,
      wsCoin: "PURR/USDC",
      szDecimals: 0,
      quote: "USDC",
      quoteTokenIdx: 0,
      tokenId: "0xpurr",
      isCanonical: true,
      isStrict: true,
      baseWeiDecimals: 5,
    });
    const row = presentAccountFillRow(
      {
        ...SPOT_FILL_ROW,
        side: "buy",
        marketLabel: purr.displayName,
        market: purr,
        fill: new SpotFill({
          oid: 3,
          tid: 33,
          coin: "PURR/USDC",
          side: "buy",
          price: "4.6252",
          size: "3",
          timestamp: 1_770_000_100_000,
          crossed: true,
          dir: "Buy",
          fee: "0.0021",
          feeToken: "PURR",
          closedPnl: "0",
          hash: "0x3",
        }),
      },
      LOCALE,
    );

    expect(row).toMatchObject({
      fee: "0.00210 PURR",
      feeValue: "0.00210",
      closedPnl: "-0.0097 USDC",
      closedPnlTone: "down",
    });
  });

  it("outcome 行走份额格式化（该市场没有 formatSizeFormatted），报价取 quoteToken", () => {
    const row = presentAccountFillRow(OUTCOME_FILL_ROW, LOCALE);

    expect(row).toMatchObject({
      coin: "Yes",
      market: "Will it ship? · Yes",
      size: "10 Yes",
      tradeValue: "6.20 USDC",
    });
  });

  it("id 取 domain 的稳定 wire fingerprint：清算成交的 tid 会退化成 0，不能拿它当身份", () => {
    // 同一毫秒、同一 tid=0 的两笔清算成交，只有价格 / 数量不同。
    const first = presentAccountFillRow(
      perpFillRow({ tid: 0, price: "180.25", size: "1" }),
      LOCALE,
    );
    const second = presentAccountFillRow(
      perpFillRow({ tid: 0, price: "180.30", size: "2" }),
      LOCALE,
    );

    expect(first.id).not.toBe(second.id);
  });

  // SIGLA-726：perps 报价额是与官方 UI 逐位对账的只读列，走官方展示口径（HALF_UP）。
  // FLOOR 会让半位恒比官方小一分（官方 3,412.72 vs 我们 3,412.71）。
  it("perps 报价额走官方展示口径四舍五入，交易页与 Portfolio 页同一个数", () => {
    const row = presentAccountFillRow(perpFillRow({ price: "3412.71733", size: "1" }), LOCALE);

    expect(row.tradeValue).toBe("3,412.72 USDC");
  });

  it("perps 报价额未到半位时与截断同值", () => {
    const row = presentAccountFillRow(perpFillRow({ price: "1234.563", size: "1" }), LOCALE);

    expect(row.tradeValue).toBe("1,234.56 USDC");
  });

  // SIGLA-736：spot / outcome 的成交额与历史订单额从 FLOOR 收进同一道「镜像权威值」门。
  // 三类权威源同是官方 HL 前端，半位样本必须同向——反向就会在 History 里出现
  // 「同一笔钱 perps 行 .72 / spot 行 .71」这种自相矛盾。
  it("spot 报价额与 perps 同向（半位进位，不再比官方小一分）", () => {
    const row = presentAccountFillRow(
      {
        ...SPOT_FILL_ROW,
        fill: new SpotFill({ ...SPOT_FILL_ROW.fill, price: "3412.71733", size: "1" }),
      },
      LOCALE,
    );

    expect(row.tradeValue).toBe("3,412.72 USDC");
  });

  it("outcome 报价额与 perps 同向（半位进位）", () => {
    const row = presentAccountFillRow(
      {
        ...OUTCOME_FILL_ROW,
        fill: new OutcomeFill({ ...OUTCOME_FILL_ROW.fill, price: "0.625", size: "1" }),
      },
      LOCALE,
    );

    expect(row.tradeValue).toBe("0.63 USDC");
  });

  // SIGLA-747：价格列与报价额同理——它是 API 权威快照的只读镜像，方向必须是官方的 HALF_UP
  // （ADR-0134 决策 1，方向由 docs/spikes/hl-display-rounding/FINDINGS.md 实测背书）。
  // 半位样本：FLOOR 会让活动流恒比官方权威值小一个最小档，跨端对账就报警。
  it("成交价列与权威快照逐位一致（半位进位，SOL 5 sig figs）", () => {
    // API 快照 180.255 → 5 sig figs 半位 → 官方印 180.26；FLOOR 会印 180.25。
    const row = presentAccountFillRow(perpFillRow({ price: "180.255", size: "1" }), LOCALE);

    expect(row.price).toBe("180.26");
  });

  it("成交价列与权威快照逐位一致（半位进位，跨千分位档）", () => {
    // API 快照 1234.55 → 5 sig figs 半位 → 官方印 1,234.6；FLOOR 会印 1,234.5。
    const row = presentAccountFillRow(perpFillRow({ price: "1234.55", size: "1" }), LOCALE);

    expect(row.price).toBe("1,234.6");
  });

  it("历史订单的限价列同向（半位进位）", () => {
    const row = presentAccountHistoricalOrderRow(perpOrderRow({ limitPrice: "1234.55" }), LOCALE);

    expect(row.price).toBe("1,234.6");
  });

  it("同一 tid 在不同 context 下不撞 id", () => {
    const perps = presentAccountFillRow(perpFillRow({ tid: 42 }), LOCALE);
    const spot = presentAccountFillRow(
      {
        ...SPOT_FILL_ROW,
        fill: new SpotFill({ ...SPOT_FILL_ROW.fill, tid: 42, price: "1", size: "1" }),
      },
      LOCALE,
    );

    expect(perps.id).not.toBe(spot.id);
  });
});

// hash / explorer 可链性 + 平仓判定（SIGLA-831）：mobile Trade History 新卡消费这组事实，
// 判定在 context 内完成（`Fill.hasRealizedPnl`），壳不按 `dir` 字符串猜测方向。
describe("成交行的 hash / 平仓判定 + 无单位数值（SIGLA-831）", () => {
  it("perps 开仓 fill：closedPnl 为 0 ⇒ isClosing 为假，hash 可链 explorer", () => {
    const row = presentAccountFillRow(perpFillRow({ hash: "0xabc" }), LOCALE);

    expect(row.isClosing).toBe(false);
    expect(row.hash).toBe("0xabc");
    expect(row.hasExplorerLink).toBe(true);
  });

  it("perps 平仓 fill：closedPnl ≠ 0 ⇒ isClosing 为真", () => {
    const row = presentAccountFillRow(perpFillRow({ closedPnl: "12.5" }), LOCALE);

    expect(row.isClosing).toBe(true);
  });

  it("TWAP 子单的全 0 hash 不可链 explorer", () => {
    const row = presentAccountFillRow(
      perpFillRow({ hash: "0x0000000000000000000000000000000000000000000000000000000000000000" }),
      LOCALE,
    );

    expect(row.hasExplorerLink).toBe(false);
  });

  it("无单位数值：sizeValue / tradeValueValue / feeValue 不带单位，quoteAsset / feeAsset 分别发布", () => {
    const row = presentAccountFillRow(perpFillRow(), LOCALE);

    expect(row.sizeValue).toBe("1.20");
    expect(row.tradeValueValue).toBe("216.30");
    expect(row.feeValue).toBe("0.0009");
    expect(row.quoteAsset).toBe("USDC");
    expect(row.feeAsset).toBe("USDC");
  });

  it("spot 行的 feeAsset 取成交自带的 feeToken，可能与 quoteAsset 不同", () => {
    const row = presentAccountFillRow(
      {
        ...SPOT_FILL_ROW,
        fill: new SpotFill({ ...SPOT_FILL_ROW.fill, feeToken: "HYPE" }),
      },
      LOCALE,
    );

    expect(row.quoteAsset).toBe("USDC");
    expect(row.feeAsset).toBe("HYPE");
  });
});

describe("时间列跟随 locale（SIGLA-656）", () => {
  // 固定档（`DD/MM/YYYY - HH:MM:SS` 手拼）已退役：三张表的时间列一律走
  // `@sigla/shared-kernel` 的 `formatDateTime`，公历 + 24 小时制 + 设备本地时区。
  it("同一行在不同 locale 下给出不同文本（真的吃了 locale，不是常量）", () => {
    const en = presentAccountFillRow(perpFillRow(), "en-US");
    const zh = presentAccountFillRow(perpFillRow(), "zh-CN");

    expect(en.time).not.toBe(zh.time);
  });

  it("恒 24 小时制、公历、时间到秒", () => {
    for (const locale of ["en-US", "zh-CN", "th-TH", "ja-JP"]) {
      const { time } = presentAccountFillRow(perpFillRow(), locale);

      expect(time).not.toMatch(/AM|PM/i);
      // 分隔符不锁死冒号：id-ID 用 `.`（`23.30.30`）。
      expect(time).toMatch(/\d{2}[:.]\d{2}[:.]\d{2}/);
      // th-TH 的 ICU 默认历法是佛历（+543 年），门面把公历钉进 locale 串压回来。
      expect(time).not.toContain("2569");
    }
  });

  it("资金费行 / 历史订单行同一口径", () => {
    const fundingRow: AccountFundingRow = {
      type: "perps",
      id: "funding-1",
      side: "buy",
      marketKey: "perp:BTC",
      marketLabel: BTC.displayName,
      market: BTC,
      event: fundingEventFromDto({
        time: 1_770_000_000_000,
        coin: "BTC",
        usdc: "-27.2947",
        szi: "0.36648",
        fundingRate: "0.000942",
      }),
    };
    const funding = presentAccountFundingRow(fundingRow, "en-US");
    const order = presentAccountHistoricalOrderRow(perpOrderRow(), "en-US");

    expect(funding.time).not.toMatch(/AM|PM/i);
    expect(order.time).not.toMatch(/AM|PM/i);
  });
});

describe("资金费行展示投影", () => {
  it("按 szDecimals 补齐 size，payment 与 rate 保留 4 位", () => {
    const row: AccountFundingRow = {
      type: "perps",
      id: "funding-2",
      side: "buy",
      marketKey: "perp:BTC",
      marketLabel: BTC.displayName,
      market: BTC,
      event: fundingEventFromDto({
        time: 1_770_000_000_000,
        coin: "BTC",
        usdc: "-27.2947",
        szi: "0.36648",
        fundingRate: "0.000942",
      }),
    };

    expect(presentAccountFundingRow(row, LOCALE)).toMatchObject({
      coin: "BTC",
      market: "BTC-USDC",
      size: "0.36648 BTC",
      positionSide: "Long",
      payment: "-27.2947 USDC",
      paymentTone: "down",
      rate: "0.0942%",
      // SIGLA-832：mobile 卡的无单位读数（单位进标签），payment 显式带符号
      sizeValue: "0.36648",
      paymentValue: "-27.2947",
    });
  });

  it("收取资金费时 paymentValue 带 + 号", () => {
    const row: AccountFundingRow = {
      type: "perps",
      id: "funding-3",
      side: "sell",
      marketKey: "perp:BTC",
      marketLabel: BTC.displayName,
      market: BTC,
      event: fundingEventFromDto({
        time: 1_770_000_000_000,
        coin: "BTC",
        usdc: "0.1436",
        szi: "-0.1",
        fundingRate: "0.000013",
      }),
    };

    expect(presentAccountFundingRow(row, LOCALE)).toMatchObject({
      positionSide: "Short",
      sizeValue: "0.10000",
      paymentValue: "+0.1436",
      paymentTone: "up",
    });
  });
});

function perpOrderRow(
  overrides: Partial<ConstructorParameters<typeof HistoricalOrder>[0]> = {},
): AccountHistoricalOrderRow {
  return {
    type: "perps",
    side: "buy",
    marketKey: "perp:SOL",
    marketLabel: SOL.displayName,
    market: SOL,
    order: new HistoricalOrder({
      oid: 17470,
      coin: "SOL",
      side: "buy",
      limitPrice: "200",
      size: "12",
      originalSize: "12",
      timestamp: 1_770_000_000_000,
      reduceOnly: false,
      orderType: "Limit",
      triggerCondition: "N/A",
      triggerPrice: "0",
      tif: "Gtc",
      isPositionTpsl: false,
      status: "filled",
      statusTimestamp: 1_770_000_000_000,
      ...overrides,
    }),
  };
}

describe("历史订单行展示投影（跨 Perps / Spot / Outcomes）", () => {
  it("perps 行发布只减仓 / 触发条件 / TP-SL 三个协议事实", () => {
    const row = presentAccountHistoricalOrderRow(perpOrderRow({ reduceOnly: true }), LOCALE);

    expect(row).toMatchObject({
      coin: "SOL",
      market: "SOL-USDC",
      // 方向标签是 perps domain 发布的仓位语义（只减仓的买单 = 平空），投影原样转发。
      direction: "Close Short",
      size: "12.00 SOL",
      reduceOnly: "Yes",
      triggerCondition: "N/A",
      tpsl: "--",
      // 快照 sz≠0 的 filled 行 = 部分成交（官方 hse）
      status: "Partially Filled",
      rawStatus: "filled",
      orderId: "17470",
    });
  });

  it("spot 行不发布只减仓：来源没有这条事实，发 null 而不是假的 No", () => {
    const row = presentAccountHistoricalOrderRow(
      {
        type: "spot",
        side: "sell",
        marketKey: "spot:@1",
        marketLabel: ETH_SPOT.displayName,
        market: ETH_SPOT,
        order: new SpotHistoricalOrder({
          oid: 900,
          coin: "@1",
          side: "sell",
          limitPrice: "3000",
          size: "0.5",
          originalSize: "1",
          timestamp: 1_770_000_000_000,
          orderType: "Limit",
          status: "canceled",
          statusTimestamp: 1_770_000_050_000,
        }),
      },
      LOCALE,
    );

    expect(row).toMatchObject({
      coin: "ETH",
      market: "ETH/USDC",
      direction: "Sell",
      directionSide: "short",
      reduceOnly: null,
      // spot 非触发单：直出 wire 值 `N/A`（SIGLA-1244），不再印 `--`。
      triggerCondition: "N/A",
      tpsl: "--",
      status: "Canceled",
    });
  });

  it("outcome 行的原始 status 按同一张官方表坍缩成短状态", () => {
    const row = presentAccountHistoricalOrderRow(
      {
        type: "outcomes",
        side: "buy",
        marketKey: "outcome:7003",
        marketLabel: "Will it ship? · Yes",
        market: OUTCOME,
        outcomeUnit: "Yes",
        order: new OutcomeHistoricalOrder({
          oid: 901,
          coin: "#70030",
          side: "buy",
          limitPrice: "0.6",
          size: "0",
          originalSize: "10",
          timestamp: 1_770_000_000_000,
          orderType: "Limit",
          status: "reduceOnlyCanceled",
          statusTimestamp: 1_770_000_060_000,
        }),
      },
      LOCALE,
    );

    expect(row).toMatchObject({
      market: "Will it ship? · Yes",
      status: "Canceled",
      rawStatus: "reduceOnlyCanceled",
      // size 为协议零值 ⇒ 缺失哨兵，且不该被贴上单位。
      size: "--",
      orderValue: "--",
      reduceOnly: null,
    });
  });

  it("整仓 TP/SL 的 size 是协议零值哨兵，官方 Order History 印 `--`（SIGLA-1244 裁决）", () => {
    const row = presentAccountHistoricalOrderRow(
      perpOrderRow({
        size: "0",
        originalSize: "0",
        isPositionTpsl: true,
        reduceOnly: true,
        orderType: "Take Profit Market",
        triggerCondition: "Price above 2400",
        triggerPrice: "2400",
      }),
      LOCALE,
    );

    expect(row.size).toBe("--");
    expect(row.orderValue).toBe("--");
  });
});

// 无单位数值 + 可选字段「无值」语义（SIGLA-830）：mobile Order History 新卡消费这组字段，
// 单位由壳插进本地化标签（如 `Size (SOL)`），故投影只发裸数值 + null，不再拼单位/DASH。
describe("历史订单行的无单位数值 + 可选字段无值语义（SIGLA-830）", () => {
  it("perps 限价单：Price / Size / Filled / Order Value 均有值，报价资产为 USDC", () => {
    const row = presentAccountHistoricalOrderRow(
      perpOrderRow({ size: "5", originalSize: "12", status: "open" }),
      LOCALE,
    );

    expect(row.quoteAsset).toBe("USDC");
    expect(row.priceValue).toBe("200.00");
    expect(row.sizeValue).toBe("5.00");
    expect(row.filledSizeValue).toBe("7.00");
    expect(row.orderValueCell).toEqual({ kind: "value", value: "2,400.00" });
    expect(row.triggerConditionValue).toBeNull();
    expect(row.tpslValue).toBeNull();
  });

  it("非触发的市价单：hasLimitPrice 为假，priceValue 是 null（不是字面量 Market）", () => {
    const row = presentAccountHistoricalOrderRow(perpOrderRow({ orderType: "Market" }), LOCALE);

    expect(row.priceValue).toBeNull();
    // 旧字符串字段仍保留字面量 Market，web 表格不受影响。
    expect(row.price).toBe("Market");
  });

  it("触发单：triggerConditionValue 携带真实条件，非触发单发 null", () => {
    const triggered = presentAccountHistoricalOrderRow(
      perpOrderRow({ orderType: "Stop Market", triggerCondition: "Price below 180.00" }),
      LOCALE,
    );
    expect(triggered.triggerConditionValue).toBe("Price below 180.00");

    const untriggered = presentAccountHistoricalOrderRow(perpOrderRow(), LOCALE);
    expect(untriggered.triggerConditionValue).toBeNull();
  });

  it("附腿 TP/SL：分别只带 TP、只带 SL、两者都带时给出 TP、SL、TP/SL", () => {
    const takeProfitOnly = presentAccountHistoricalOrderRow(
      perpOrderRow({
        attachedTpslLegs: [
          {
            kind: "takeProfit",
            execution: "market",
            triggerCondition: "N/A",
            triggerPrice: "0",
            limitPrice: "0",
            size: "12",
          },
        ],
      }),
      LOCALE,
    );
    expect(takeProfitOnly.tpslValue).toBe("TP");

    const stopLossOnly = presentAccountHistoricalOrderRow(
      perpOrderRow({
        attachedTpslLegs: [
          {
            kind: "stopLoss",
            execution: "market",
            triggerCondition: "N/A",
            triggerPrice: "0",
            limitPrice: "0",
            size: "12",
          },
        ],
      }),
      LOCALE,
    );
    expect(stopLossOnly.tpslValue).toBe("SL");

    const both = presentAccountHistoricalOrderRow(
      perpOrderRow({
        attachedTpslLegs: [
          {
            kind: "takeProfit",
            execution: "market",
            triggerCondition: "N/A",
            triggerPrice: "0",
            limitPrice: "0",
            size: "12",
          },
          {
            kind: "stopLoss",
            execution: "market",
            triggerCondition: "N/A",
            triggerPrice: "0",
            limitPrice: "0",
            size: "12",
          },
        ],
      }),
      LOCALE,
    );
    expect(both.tpslValue).toBe("TP/SL");
  });

  it("整仓 TP/SL 市价单：sizeValue 是 null，orderValueCell 无值", () => {
    const row = presentAccountHistoricalOrderRow(
      perpOrderRow({
        size: "0",
        originalSize: "0",
        isPositionTpsl: true,
        reduceOnly: true,
        orderType: "Take Profit Market",
        triggerCondition: "Price above 2400",
        triggerPrice: "2400",
      }),
      LOCALE,
    );

    expect(row.sizeValue).toBeNull();
    expect(row.orderValueCell).toEqual({ kind: "none" });
  });

  it("spot / outcome 行的 quoteAsset 各取自己的报价 token", () => {
    const spot = presentAccountHistoricalOrderRow(
      {
        type: "spot",
        side: "sell",
        marketKey: "spot:@1",
        marketLabel: ETH_SPOT.displayName,
        market: ETH_SPOT,
        order: new SpotHistoricalOrder({
          oid: 900,
          coin: "@1",
          side: "sell",
          limitPrice: "3000",
          size: "0.5",
          originalSize: "1",
          timestamp: 1_770_000_000_000,
          orderType: "Limit",
          status: "canceled",
          statusTimestamp: 1_770_000_050_000,
        }),
      },
      LOCALE,
    );
    expect(spot.quoteAsset).toBe(ETH_SPOT.quote);
    expect(spot.sizeValue).toBe("0.5000");
    expect(spot.filledSizeValue).toBe("0.5000");

    const outcome = presentAccountHistoricalOrderRow(
      {
        type: "outcomes",
        side: "buy",
        marketKey: "outcome:7003",
        marketLabel: "Will it ship? · Yes",
        market: OUTCOME,
        outcomeUnit: "Yes",
        order: new OutcomeHistoricalOrder({
          oid: 901,
          coin: "#70030",
          side: "buy",
          limitPrice: "0.6",
          size: "0",
          originalSize: "10",
          timestamp: 1_770_000_000_000,
          orderType: "Limit",
          status: "reduceOnlyCanceled",
          statusTimestamp: 1_770_000_060_000,
        }),
      },
      LOCALE,
    );
    expect(outcome.quoteAsset).toBe(OUTCOME.quoteToken);
    // size 为协议零值哨兵 ⇒ 无值。
    expect(outcome.sizeValue).toBeNull();
    expect(outcome.orderValueCell).toEqual({ kind: "none" });
  });
});

// spot / outcome 市价单（FrontendMarket）与 perps 同一谓词 `hasLimitPrice`（SIGLA-1244）：
// limitPx 只是滑点保护价，官方 Order History 的 Price / Order Value 都印 `Market`。
describe("历史订单行 spot / outcome 市价单（SIGLA-1244）", () => {
  const spotRow = (orderType: string, triggerCondition?: string) =>
    presentAccountHistoricalOrderRow(
      {
        type: "spot",
        side: "buy",
        marketKey: "spot:@1",
        marketLabel: ETH_SPOT.displayName,
        market: ETH_SPOT,
        order: new SpotHistoricalOrder({
          oid: 910,
          coin: "@1",
          side: "buy",
          limitPrice: "3000",
          size: "3",
          originalSize: "3",
          timestamp: 1_770_000_000_000,
          orderType,
          ...(triggerCondition === undefined ? {} : { triggerCondition }),
          status: "open",
          statusTimestamp: 1_770_000_050_000,
        }),
      },
      LOCALE,
    );

  it("spot Market：Price / Order Value = Market，Trigger Conditions = N/A", () => {
    const row = spotRow("Market");
    expect(row.price).toBe("Market");
    expect(row.priceValue).toBeNull();
    expect(row.orderValue).toBe("Market");
    expect(row.orderValueCell).toEqual({ kind: "market" });
    expect(row.triggerCondition).toBe("N/A");
    expect(row.triggerConditionValue).toBeNull();
  });

  it("spot Limit：Price / Order Value 照旧（size × limit）", () => {
    const row = presentAccountHistoricalOrderRow(
      {
        type: "spot",
        side: "buy",
        marketKey: "spot:@1",
        marketLabel: ETH_SPOT.displayName,
        market: ETH_SPOT,
        order: new SpotHistoricalOrder({
          oid: 911,
          coin: "@1",
          side: "buy",
          limitPrice: "3000",
          size: "2",
          originalSize: "3",
          timestamp: 1_770_000_000_000,
          orderType: "Limit",
          status: "canceled",
          statusTimestamp: 1_770_000_050_000,
        }),
      },
      LOCALE,
    );
    expect(row.priceValue).not.toBeNull();
    expect(row.price).not.toBe("Market");
    expect(row.orderValueCell).toEqual({ kind: "value", value: "6,000.00" });
  });

  it("spot 触发单：Trigger Conditions 直出 wire 值，不在投影里硬编码", () => {
    const row = spotRow("Stop Limit", "Price below 2900");
    expect(row.triggerCondition).toBe("Price below 2900");
    expect(row.triggerConditionValue).toBe("Price below 2900");
  });

  it("outcome Market：Price / Order Value = Market", () => {
    const row = presentAccountHistoricalOrderRow(
      {
        type: "outcomes",
        side: "buy",
        marketKey: "outcome:7003",
        marketLabel: "Will it ship? · Yes",
        market: OUTCOME,
        outcomeUnit: "Yes",
        order: new OutcomeHistoricalOrder({
          oid: 912,
          coin: "#70030",
          side: "buy",
          limitPrice: "0.6",
          size: "10",
          originalSize: "10",
          timestamp: 1_770_000_000_000,
          orderType: "Market",
          status: "open",
          statusTimestamp: 1_770_000_060_000,
        }),
      },
      LOCALE,
    );
    expect(row.price).toBe("Market");
    expect(row.priceValue).toBeNull();
    expect(row.orderValue).toBe("Market");
    expect(row.orderValueCell).toEqual({ kind: "market" });
  });
});

// 触发市价单（Stop / Take Market）的订单额（SIGLA-1118）：HL 下发的 limitPx 只是滑点保护价，
// 订单价值不可确定，官方 Order History 在有剩余量的行上印 `Market`（与 Open Orders 投影同口径）。
// https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types
describe("历史订单行 Order Value 三态（SIGLA-1118）", () => {
  const stopMarket = {
    orderType: "Stop Market",
    triggerCondition: "Price above 116.43",
    triggerPrice: "116.43",
    limitPrice: "128.07",
    size: "0.11",
    originalSize: "0.11",
  } as const;

  it.each([
    ["Stop Market Open", { ...stopMarket, status: "open" }],
    ["Stop Market Triggered", { ...stopMarket, status: "triggered" }],
    ["Take Market Open", { ...stopMarket, orderType: "Take Market", status: "open" }],
    ["Stop Market Canceled（有剩余量）", { ...stopMarket, status: "canceled" }],
  ] as const)("%s 行：Order Value 发布 market 判别，字符串字段印 Market", (_, overrides) => {
    const row = perpOrderRow(overrides);

    expect(accountOrderFormat.value(row)).toEqual({ kind: "market" });
    const presented = presentAccountHistoricalOrderRow(row, LOCALE);
    expect(presented.orderValueCell).toEqual({ kind: "market" });
    expect(presented.orderValue).toBe("Market");
  });

  it("Filled 行（sz=0）：无值，印 --", () => {
    const row = perpOrderRow({ ...stopMarket, size: "0", status: "filled" });

    expect(accountOrderFormat.value(row)).toEqual({ kind: "none" });
    const presented = presentAccountHistoricalOrderRow(row, LOCALE);
    expect(presented.orderValueCell).toEqual({ kind: "none" });
    expect(presented.orderValue).toBe("--");
  });

  it("Stop Limit / Take Limit 行：保持 size × limit + USDC", () => {
    for (const orderType of ["Stop Limit", "Take Limit"]) {
      const row = perpOrderRow({ ...stopMarket, orderType, limitPrice: "120", status: "open" });

      expect(accountOrderFormat.value(row)).toEqual({ kind: "value", value: "13.20" });
      const presented = presentAccountHistoricalOrderRow(row, LOCALE);
      expect(presented.orderValueCell).toEqual({ kind: "value", value: "13.20" });
      expect(presented.orderValue).toBe("13.20 USDC");
    }
  });

  it("整仓 TP/SL 行（协议零 size 哨兵）：无值，印 --", () => {
    const row = perpOrderRow({
      ...stopMarket,
      orderType: "Take Profit Market",
      size: "0",
      originalSize: "0",
      isPositionTpsl: true,
      reduceOnly: true,
      status: "open",
    });

    expect(accountOrderFormat.value(row)).toEqual({ kind: "none" });
    expect(presentAccountHistoricalOrderRow(row, LOCALE).orderValueCell).toEqual({ kind: "none" });
  });
});

describe("presentAccountOrderStatus（SIGLA-1243：三个来源同一 status 同一输出）", () => {
  const spotRow = (status: string): AccountHistoricalOrderRow => ({
    type: "spot",
    side: "buy",
    marketKey: "spot:@1",
    marketLabel: ETH_SPOT.displayName,
    market: ETH_SPOT,
    order: new SpotHistoricalOrder({
      oid: 1,
      coin: "@1",
      side: "buy",
      limitPrice: "3000",
      size: "0",
      originalSize: "1",
      timestamp: 1,
      orderType: "Limit",
      status,
      statusTimestamp: 2,
    }),
  });
  const outcomeRow = (status: string): AccountHistoricalOrderRow => ({
    type: "outcomes",
    side: "buy",
    marketKey: "outcome:7003",
    marketLabel: "Will it ship? · Yes",
    market: OUTCOME,
    outcomeUnit: "Yes",
    order: new OutcomeHistoricalOrder({
      oid: 2,
      coin: "#70030",
      side: "buy",
      limitPrice: "0.6",
      size: "0",
      originalSize: "10",
      timestamp: 1,
      orderType: "Limit",
      status,
      statusTimestamp: 2,
    }),
  });

  it.each([
    ["badAloPxRejected", "Rejected"],
    ["minTradeNtlRejected", "Rejected"],
    ["marginCanceled", "Margin Canceled"],
    ["siblingFilledCanceled", "Canceled"],
    ["triggered", "Triggered"],
  ])("%s 在 perps / spot / outcomes 三行输出一致 → %s", (status, main) => {
    const expected = { status: main, reason: status === "triggered" ? null : status };
    expect(presentAccountOrderStatus(perpOrderRow({ status, size: "0" }))).toEqual(expected);
    expect(presentAccountOrderStatus(spotRow(status))).toEqual(expected);
    expect(presentAccountOrderStatus(outcomeRow(status))).toEqual(expected);
  });
});
