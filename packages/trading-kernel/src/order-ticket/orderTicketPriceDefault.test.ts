import { describe, expect, it } from "vitest";

import {
  priceSourceAfterOrderTicketIntent,
  synchronizeOrderTicketPriceDefault,
  type OrderTicketPriceDefaultPolicy,
  type OrderTicketPriceDefaultState,
} from "./orderTicketPriceDefault";

interface Draft {
  readonly price: string;
  readonly orderType: "limit" | "market";
}

const policy: OrderTicketPriceDefaultPolicy<Draft> = {
  wantsDefaultPrice: (draft) => draft.orderType === "limit",
  resetForMarket: (draft) => ({ ...draft, price: "" }),
};

// 量化桩：只截到 1 位小数，验证预填值走 context 提供的门。
const quantize = (mid: string) => mid.replace(/(\.\d)\d*$/, "$1");

function state(
  partial: Omit<Partial<OrderTicketPriceDefaultState<Draft>>, "draft"> & {
    readonly draft?: Partial<Draft>;
  } = {},
): OrderTicketPriceDefaultState<Draft> {
  return {
    marketCoin: partial.marketCoin ?? null,
    priceSource: partial.priceSource ?? null,
    draft: { price: "", orderType: "limit", ...partial.draft },
  };
}

const sync = (current: OrderTicketPriceDefaultState<Draft>, marketCoin: string, mid?: string) =>
  synchronizeOrderTicketPriceDefault(policy, current, {
    marketCoin,
    ...(mid !== undefined ? { mid } : {}),
    quantize,
  });

describe("synchronizeOrderTicketPriceDefault", () => {
  it("进入市场：mid 未到挂起，首个 mid 经 quantize 预填，之后 mid 不改写", () => {
    const entered = sync(state(), "A");
    expect(entered.draft.price).toBe("");
    const filled = sync(entered, "A", "1.234");
    expect(filled.draft.price).toBe("1.2");
    expect(sync(filled, "A", "9.9")).toBe(filled);
  });

  it("用户来源不被覆盖，无变化返回原引用", () => {
    const user = state({ marketCoin: "A", priceSource: { kind: "user" } });
    expect(sync(user, "A", "1.2")).toBe(user);
  });

  it("切市场：自动值跟到新市场 mid", () => {
    const filled = sync(sync(state(), "A"), "A", "1.2");
    expect(sync(filled, "B", "5.55").draft.price).toBe("5.5");
  });

  it("非限价类订单：仍是自动值则清掉，不预填", () => {
    const filled = sync(state(), "A", "1.2");
    const left = sync({ ...filled, draft: { ...filled.draft, orderType: "market" } }, "A", "1.3");
    expect(left).toMatchObject({ draft: { price: "" }, priceSource: null });
  });
});

describe("priceSourceAfterOrderTicketIntent", () => {
  const current = state({
    marketCoin: "A",
    priceSource: { kind: "automatic", marketCoin: "A", value: "1.2" },
    draft: { price: "1.2" },
  });

  it("enterPrice 恒为用户来源（含清空）", () => {
    expect(
      priceSourceAfterOrderTicketIntent({
        current,
        nextDraft: { ...current.draft, price: "" },
        intent: { type: "enterPrice" },
        automaticMarketCoin: "A",
      }),
    ).toEqual({ kind: "user" });
  });

  it("切单型清空价 ⇒ 无来源（再进限价类可预填）", () => {
    expect(
      priceSourceAfterOrderTicketIntent({
        current,
        nextDraft: { orderType: "market", price: "" },
        intent: { type: "switchOrderType" },
        automaticMarketCoin: "A",
      }),
    ).toBeNull();
  });

  it("切单型时 reducer 回填的价 ⇒ 自动来源", () => {
    const empty = state({ marketCoin: "A", draft: { orderType: "market" } });
    expect(
      priceSourceAfterOrderTicketIntent({
        current: empty,
        nextDraft: { orderType: "limit", price: "1.2" },
        intent: { type: "switchOrderType" },
        automaticMarketCoin: "A",
      }),
    ).toEqual({ kind: "automatic", marketCoin: "A", value: "1.2" });
  });

  it("价不变保留原来源；其余改价 intent（盘口点价等）算用户", () => {
    expect(
      priceSourceAfterOrderTicketIntent({
        current,
        nextDraft: current.draft,
        intent: { type: "enterSize" },
        automaticMarketCoin: "A",
      }),
    ).toBe(current.priceSource);
    expect(
      priceSourceAfterOrderTicketIntent({
        current,
        nextDraft: { ...current.draft, price: "1.1" },
        intent: { type: "takeBookLevel" },
        automaticMarketCoin: "A",
      }),
    ).toEqual({ kind: "user" });
  });
});
