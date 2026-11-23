import { describe, expect, it } from "vitest";

import type { DataApiActivityDto } from "./dataApiDto";
import { mapActivity } from "./mapActivity";

// 以下 DTO 全部是**实测线上原文**（`/activity?user=0x204f72f3…&type=<T>&limit=1`，2026-07-17）。
// 🔴 注意每个非-TRADE 行的 `price: 0` / `side: ""` / `asset: ""` / `outcome: ""`——
// FINDINGS 上表写的「空」**是零值/空串哨兵，不是字段缺席**（LANDMINE-6）。

const TRADE_DTO: DataApiActivityDto = {
  proxyWallet: "0x204f72f35326db932158cba6adff0b9a1da95e14",
  timestamp: 1784266267,
  conditionId: "0xeeb315adacd5896c3a35dd1a61cff8feee26bcbf2956d381f77142043b44589e",
  type: "TRADE",
  size: 66.837208,
  usdcSize: 29.559079,
  transactionHash: "0xa6423f7805c41f34613fb7671cbd89f4f03c892db83905545ef0af9d6955a7a9",
  price: 0.4299999934,
  asset: "101600589424378591184765822608330415121198702550740155756796729251727566498908",
  side: "BUY",
  outcomeIndex: 999,
  title: "Henan FC vs. Qingdao Hainiu FC: 1st Half O/U 1.5",
  slug: "chi-hen-hai-2026-07-17-first-half-total-1pt5",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/chinese-super-league.png",
  eventSlug: "", // ⚠️ 实测：TRADE 行的 eventSlug 可以是空串（slug 有值）⇒ 不能假设可跳
  outcome: "Over", // ⚠️ 任意字符串（非 Yes/No）
};

const REDEEM_DTO: DataApiActivityDto = {
  proxyWallet: "0x204f72f35326db932158cba6adff0b9a1da95e14",
  timestamp: 1784265666,
  conditionId: "0xe0b26ebf1debc745da635e9a34df6fc74c3871349a7e166a66c72db55822d82d",
  type: "REDEEM",
  size: 0, // ⚠️ 实测 18/153 行如此：输家侧兑付 $0，**合法行非脏数据**
  usdcSize: 0,
  transactionHash: "0x169ac37c9a257340cc14103bde65491ecef3c10414f04f4c6f79f0bdbfcbbf0c",
  price: 0, // 🔴 零哨兵——不是「以 $0 成交」
  asset: "",
  side: "",
  outcomeIndex: 999,
  title: "Seattle Sounders FC vs. Portland Timbers: O/U 1.5",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/mls.png",
  eventSlug: "mls-sea-por-2026-07-16-more-markets",
  outcome: "",
};

const MERGE_DTO: DataApiActivityDto = {
  proxyWallet: "0x204f72f35326db932158cba6adff0b9a1da95e14",
  timestamp: 1784263869,
  conditionId: "0xfd565955b77aa7d5dc969e740eaf052dba31b9ceed59b5bdaeec9b5d37a16542",
  type: "MERGE",
  size: 12899.2972,
  usdcSize: 12899.2972,
  transactionHash: "0x544bb9544e6e947beb89b6e96bb20de5d47b6a0eaf1c64da1a4822a26226ace4",
  price: 0,
  asset: "",
  side: "",
  title: "France vs. England: O/U 4.5",
  icon: "https://polymarket-upload.s3.us-east-2.amazonaws.com/soccer.png",
  eventSlug: "fifwc-fra-eng-2026-07-18-more-markets",
  outcome: "",
};

// 🔴 账户级入账：连 title / conditionId 都没有 ⇒ 稿子那套「缩略图+市场名+outcome」根本套不上。
const REWARD_DTO: DataApiActivityDto = {
  proxyWallet: "0x204f72f35326db932158cba6adff0b9a1da95e14",
  timestamp: 1784247305,
  conditionId: "",
  type: "REWARD",
  size: 0.1614,
  usdcSize: 0.1614,
  transactionHash: "0x12b747d62b689929e17eebe3443c7652dabcb3a32d416def80c31a26e42cd6ae",
  price: 0,
  asset: "",
  side: "",
  title: "",
  slug: "",
  icon: "",
  eventSlug: "",
  outcome: "",
};

const MAKER_REBATE_DTO: DataApiActivityDto = {
  ...REWARD_DTO,
  type: "MAKER_REBATE",
  size: 780.14,
  usdcSize: 780.14,
  transactionHash: "0xf4a0c8035003f6d9e17e9f8d984397a8863c72659852420ab9c202614bab3c0b",
};

describe("mapActivity — 边界", () => {
  it("🔴 丢弃 `proxyWallet`（纯回显、非事实）", () => {
    const activity = mapActivity(TRADE_DTO)!;
    expect(Object.values(activity)).not.toContain(TRADE_DTO.proxyWallet);
  });

  it("缺 `type`（无从判断行形态）→ null，该行丢弃", () => {
    expect(mapActivity({ ...TRADE_DTO, type: null })).toBeNull();
    expect(mapActivity({})).toBeNull();
  });

  it("JSON float 经 safeBN 归一（含高精度成交价）", () => {
    const activity = mapActivity(TRADE_DTO)!;
    expect(activity.size.toString()).toBe("66.837208");
    expect(activity.usdcSize.toString()).toBe("29.559079");
    expect(activity.price!.toString()).toBe("0.4299999934");
  });

  it("行 id 稳定且区分同 tx 内多腿（Data API 不给行 id）", () => {
    expect(mapActivity(TRADE_DTO)!.id).toBe(mapActivity(TRADE_DTO)!.id);
    const otherLeg = mapActivity({ ...TRADE_DTO, asset: "999" })!;
    expect(otherLeg.id).not.toBe(mapActivity(TRADE_DTO)!.id);
  });
});

describe("mapActivity — 🔴 每 type 极不均质的字段形状（照稿写必崩）", () => {
  it("`TRADE`：唯一字段齐全 → 完整行", () => {
    const activity = mapActivity(TRADE_DTO)!;
    expect(activity.shape).toBe("trade");
    expect(activity.side).toBe("BUY");
    expect(activity.price!.toString()).toBe("0.4299999934");
    expect(activity.outcome).toBe("Over");
    expect(activity.title).toBe("Henan FC vs. Qingdao Hainiu FC: 1st Half O/U 1.5");
  });

  it("🔴 `REDEEM` 的 `price: 0` 是**零哨兵**→ 映成 null（不得渲成「成交价 $0.00」）", () => {
    // 这是 LANDMINE-6：`dto.price ?? null` 接不住 0，会与「REDEEM 兑付 $0」混淆成同一回事。
    const activity = mapActivity(REDEEM_DTO)!;
    expect(activity.price).toBeNull();
    // 而 usdcSize 的 0 是**真实的金额**（输家侧兑 $0）——两者必须区分得出。
    expect(activity.usdcSize.isZero()).toBe(true);
  });

  it("`REDEEM` / `MERGE`：无 outcome / price / side ⇒ 这些列留空、不编造", () => {
    for (const dto of [REDEEM_DTO, MERGE_DTO]) {
      const activity = mapActivity(dto)!;
      expect(activity.shape).toBe("market-event");
      expect(activity.price).toBeNull();
      expect(activity.side).toBeNull(); // 空串哨兵 ≠ BUY
      expect(activity.outcome).toBeNull(); // 无法显示 Yes/No
      // 但 title 有 ⇒ 仍能显示市场。
      expect(activity.title).not.toBeNull();
    }
  });

  it("`REDEEM` 可 size=usdcSize=0（输家侧兑付 $0）——**合法行**，不得当异常滤掉", () => {
    const activity = mapActivity(REDEEM_DTO)!;
    expect(activity).not.toBeNull();
    expect(activity.size.isZero()).toBe(true);
    expect(activity.usdcSize.isZero()).toBe(true);
  });

  it("🔴 `REWARD` / `*_REBATE`：连 title / icon 都没有 ⇒ 账户级入账行（无市场）", () => {
    for (const dto of [REWARD_DTO, MAKER_REBATE_DTO]) {
      const activity = mapActivity(dto)!;
      expect(activity.shape).toBe("account-credit");
      // 稿子那套「缩略图 + 市场名 + outcome」在这些行上无处可套。
      expect(activity.title).toBeNull();
      expect(activity.icon).toBeNull();
      expect(activity.outcome).toBeNull();
      expect(activity.usdcSize.isGreaterThan(0)).toBe(true);
    }
  });

  it("🔴 无样本的 enum（SPLIT/CONVERSION/YIELD/REFERRAL_REWARD）→ 通用兜底行，不猜排版", () => {
    for (const type of ["SPLIT", "CONVERSION", "YIELD", "REFERRAL_REWARD"]) {
      const activity = mapActivity({ type, usdcSize: 5, timestamp: 1 })!;
      expect(activity.shape).toBe("generic");
      // 没见过的形状 ⇒ 不猜方向（渲无符号金额才是实话）。
      expect(activity.isCredit).toBeNull();
    }
  });

  it("未知 / 新增 type 落兜底行，不让整页炸", () => {
    const activity = mapActivity({ type: "SOME_FUTURE_TYPE", usdcSize: 1, timestamp: 1 })!;
    expect(activity.shape).toBe("generic");
    expect(activity.isCredit).toBeNull();
  });

  it("`eventSlug` 空串（实测 TRADE 行如此）→ null（行不可跳，不给死链）", () => {
    expect(mapActivity(TRADE_DTO)!.eventSlug).toBeNull();
    expect(mapActivity(MERGE_DTO)!.eventSlug).toBe("fifwc-fra-eng-2026-07-18-more-markets");
  });
});

describe("PredictionActivity — 资金方向（不猜）", () => {
  it("BUY 流出 / SELL 流入", () => {
    expect(mapActivity(TRADE_DTO)!.isCredit).toBe(false);
    expect(mapActivity({ ...TRADE_DTO, side: "SELL" })!.isCredit).toBe(true);
  });

  it("REDEEM / MERGE = 兑回 USDC ⇒ 流入", () => {
    expect(mapActivity(REDEEM_DTO)!.isCredit).toBe(true);
    expect(mapActivity(MERGE_DTO)!.isCredit).toBe(true);
  });

  it("REWARD / rebate ⇒ 流入", () => {
    expect(mapActivity(REWARD_DTO)!.isCredit).toBe(true);
    expect(mapActivity(MAKER_REBATE_DTO)!.isCredit).toBe(true);
  });

  it("🔴 无依据判断方向 → null（猜一个方向 = 给用户一个看起来很确定的谎）", () => {
    expect(mapActivity({ type: "YIELD", usdcSize: 1 })!.isCredit).toBeNull();
  });
});
