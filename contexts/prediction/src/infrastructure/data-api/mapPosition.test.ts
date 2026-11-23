import { describe, expect, it } from "vitest";

import type { DataApiPositionDto } from "./dataApiDto";
import { mapPosition } from "./mapPosition";

// 实测 Data API 真实响应行（主 whale `0x204f72f3…`，FINDINGS §1 的 500 行样本之一）。
// 数值刻意保留线上原样的 JSON float 精度——`safeBN` 归一是本 mapper 的职责之一。
const TRADE_DTO: DataApiPositionDto = {
  proxyWallet: "0x204f72f35326db932158cba6adff0b9a1da95e14", // ⚠️ 查询参数的纯回显、非事实
  asset: "2827065993000000000000000000000000000000000000000000000000000000000000000000",
  conditionId: "0x835c8683d3e42ffcd3cf460bafb86d8b4dc90b55a85ee527735c76098f967cf3",
  size: 752893.0286,
  avgPrice: 0.9531,
  initialValue: 717583.5,
  currentValue: 727670.1,
  cashPnl: 10086.6,
  percentPnl: 1.4056, // 🔴 百分数：意即 +1.4056%，不是 +140.56%
  totalBought: 800000.5,
  realizedPnl: 22053.75,
  percentRealizedPnl: 3.0722,
  curPrice: 0.9665,
  redeemable: false,
  mergeable: true,
  title: "Will the U.S. invade Iran before 2027? ", // 尾随空格（真实数据 quirk）
  slug: "will-the-us-invade-iran-before-2027",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/x.png",
  eventId: "662979",
  eventSlug: "will-the-us-invade-iran-before-2027",
  outcome: "Yes",
  outcomeIndex: 0,
  oppositeOutcome: "No",
  endDate: "2027-01-01",
  negativeRisk: false,
};

// 实测赢家侧 redeemable 行（`0x95f51617…`，FINDINGS §7）。curPrice 钉死 1，盘口已拆。
const REDEEMABLE_WON_DTO: DataApiPositionDto = {
  proxyWallet: "0x95f51617e900f7d4df2894d77a73c1b2b269779f",
  asset: "79435452904522646337963999896685387233702203122449688949666219887615216341057",
  conditionId: "0x3b1207d9ded7934b1a19d28f2ff651094c1f39a97436cb2d224f917d583a4117",
  size: 0.8334,
  avgPrice: 0.4,
  initialValue: 0.3333,
  currentValue: 0.8334,
  cashPnl: 0.5,
  percentPnl: 149.988,
  totalBought: 31.5,
  realizedPnl: 3.0666,
  percentRealizedPnl: -93.3857,
  curPrice: 1,
  redeemable: true,
  mergeable: false, // ⚠️ 实测 redeemable ∧ mergeable 可同真（25/3997）——本行恰为 false
  title: "Boston Red Sox vs. New York Mets",
  slug: "mlb-bos-nym-2026-07-11",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/Repetitive-markets/MLB.jpg",
  eventId: "673093",
  eventSlug: "mlb-bos-nym-2026-07-11",
  outcome: "Boston Red Sox", // ⚠️ 队名，非 Yes/No——配色不得从 label 猜
  outcomeIndex: 0,
  oppositeOutcome: "New York Mets",
  endDate: "2026-07-18",
  negativeRisk: false,
};

// 实测输家侧 redeemable 行（主 whale，FINDINGS §7）。curPrice 钉死 0、icon 空串、全额亏光。
const REDEEMABLE_LOST_DTO: DataApiPositionDto = {
  proxyWallet: "0x204f72f35326db932158cba6adff0b9a1da95e14",
  asset: "111224792351028900246834934879584892601561207152253410375418197812071804897425",
  conditionId: "0x835c8683d3e42ffcd3cf460bafb86d8b4dc90b55a85ee527735c76098f967cf3",
  size: 2562.1783,
  avgPrice: 0.0274,
  initialValue: 70.4573,
  currentValue: 0,
  cashPnl: -70.4573,
  percentPnl: -99.9999,
  totalBought: 2562.1783,
  realizedPnl: 0,
  percentRealizedPnl: -100,
  curPrice: 0,
  redeemable: true,
  mergeable: false,
  title: "Exact Score: Seattle Sounders FC 0 - 0 Portland Timbers?",
  slug: "mls-sea-por-2026-07-16-exact-score-0-0",
  icon: "", // ⚠️ 空串（实测 23% 的行如此）
  eventId: "662979",
  eventSlug: "mls-sea-por-2026-07-16-exact-score",
  outcome: "Yes",
  outcomeIndex: 0,
  negativeRisk: true,
};

describe("mapPosition", () => {
  it("🔴 丢弃 `proxyWallet`——它是查询参数的纯回显、非事实（下游永不见此字段）", () => {
    const position = mapPosition(TRADE_DTO)!;
    expect(Object.keys(position)).not.toContain("proxyWallet");
    // 也不许改名混进来：整个实体上不该有任何等于该回显值的字段。
    expect(Object.values(position)).not.toContain(TRADE_DTO.proxyWallet);
  });

  it("JSON float 经 safeBN 归一为 BigNumber（下游全程 BigNumber）", () => {
    const position = mapPosition(TRADE_DTO)!;
    expect(position.size.toString()).toBe("752893.0286");
    expect(position.currentValue.toString()).toBe("727670.1");
    expect(position.cashPnl.toString()).toBe("10086.6");
  });

  it("🔴 `percentPnl` 原样保留百分数单位——mapper 不得替它 ×100 或 ÷100", () => {
    // 线上 1.4056 意即 +1.4056%。任何一侧的缩放都会放大/缩小 100 倍。
    expect(mapPosition(TRADE_DTO)!.percentPnl.toString()).toBe("1.4056");
    expect(mapPosition(REDEEMABLE_LOST_DTO)!.percentPnl.toString()).toBe("-99.9999");
  });

  it("🔴 `avgPrice` 原样保留（4dp 展示值）——`size × avgPrice ≠ initialValue`，成本只认 initialValue", () => {
    const position = mapPosition(TRADE_DTO)!;
    // 实测 346/500 行对不上：此处坐实两者确实不等，且 mapper 不「修正」它。
    expect(position.size.times(position.avgPrice).toFixed(2)).not.toBe(
      position.initialValue.toFixed(2),
    );
    expect(position.initialValue.toString()).toBe("717583.5");
  });

  it("`size ≠ totalBought`（卖出后）——两个量各自映，不混用", () => {
    const position = mapPosition(TRADE_DTO)!;
    expect(position.size.toString()).toBe("752893.0286");
    expect(position.totalBought.toString()).toBe("800000.5");
    expect(position.size.isEqualTo(position.totalBought)).toBe(false);
  });

  it("`icon` 空串（实测 23%）→ null，缩略图兜底（防空串 src 泄漏到 <img>）", () => {
    expect(mapPosition(REDEEMABLE_LOST_DTO)!.icon).toBeNull();
    expect(mapPosition({ ...TRADE_DTO, icon: null })!.icon).toBeNull();
    expect(mapPosition(TRADE_DTO)!.icon).toBe(TRADE_DTO.icon);
  });

  it("`title` / `outcome` 去尾随空格（真实数据 quirk）", () => {
    expect(mapPosition(TRADE_DTO)!.title).toBe("Will the U.S. invade Iran before 2027?");
  });

  it("缺 `asset`（identity，无法定位/去重）→ null，该行丢弃", () => {
    expect(mapPosition({ ...TRADE_DTO, asset: null })).toBeNull();
    expect(mapPosition({ ...TRADE_DTO, asset: "" })).toBeNull();
    expect(mapPosition({})).toBeNull();
  });

  it("malformed / 缺省数值经 safeBN 兜底 0（渲 $0 而非 NaN）", () => {
    const position = mapPosition({ asset: "0x1", size: "abc", currentValue: null })!;
    expect(position.size.isZero()).toBe(true);
    expect(position.currentValue.isZero()).toBe(true);
    expect(position.cashPnl.isZero()).toBe(true);
    // NaN 泄漏到 UI 是这条守卫要杀的东西。
    expect(position.size.isNaN()).toBe(false);
  });

  it("数值收 string 版（线上今为 float，两型都吃）", () => {
    const position = mapPosition({ ...TRADE_DTO, size: "123.45", currentValue: "99.9" })!;
    expect(position.size.toString()).toBe("123.45");
    expect(position.currentValue.toString()).toBe("99.9");
  });

  it("缺 `redeemable` → 按未结算兜底（把未知渲成「已定局」是更坏的谎）", () => {
    expect(mapPosition({ asset: "0x1" })!.redeemable).toBe(false);
    expect(mapPosition({ ...TRADE_DTO, redeemable: null })!.redeemable).toBe(false);
  });
});

describe("PredictionPosition 派生（组件里不许裸算）", () => {
  it("`isProfit` = `cashPnl >= 0`（Profit/Loss 筛选的唯一判据；持平归 Profit）", () => {
    expect(mapPosition(TRADE_DTO)!.isProfit).toBe(true);
    expect(mapPosition(REDEEMABLE_LOST_DTO)!.isProfit).toBe(false);
    expect(mapPosition({ asset: "0x1", cashPnl: 0 })!.isProfit).toBe(true);
  });

  it("`toWin` = size（每股赢家份额兑 $1，CTF 恒定）", () => {
    expect(mapPosition(TRADE_DTO)!.toWin.toString()).toBe("752893.0286");
  });

  it("🔴 `settlement`：redeemable 行按 curPrice 分赢/输两态（实测两侧都会 redeemable:true）", () => {
    expect(mapPosition(REDEEMABLE_WON_DTO)!.settlement).toBe("won");
    expect(mapPosition(REDEEMABLE_LOST_DTO)!.settlement).toBe("lost");
  });

  it("未结算行 `settlement` = null（哪怕价格恰好在 0/1）", () => {
    expect(mapPosition(TRADE_DTO)!.settlement).toBeNull();
    // 实测 redeemable=false 里确有 curPrice=1 的行（6 行）⇒ 价格不是判据，redeemable 才是。
    expect(mapPosition({ ...TRADE_DTO, curPrice: 1, redeemable: false })!.settlement).toBeNull();
  });

  it("输家侧 redeemable 行：全额亏光（cashPnl ≡ −initialValue，实测 0/3927 违反）", () => {
    const position = mapPosition(REDEEMABLE_LOST_DTO)!;
    expect(position.currentValue.isZero()).toBe(true);
    expect(position.cashPnl.toString()).toBe(position.initialValue.negated().toString());
  });
});
