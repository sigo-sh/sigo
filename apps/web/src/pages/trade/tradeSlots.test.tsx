import { isValidElement, type ReactElement } from "react";
import { describe, expect, it } from "vitest";

import { CompactPerpOrderBook } from "./CompactTradeChrome";
import { FavoriteBar } from "./market-data/FavoriteBar";
import { SpotOrderBookView } from "./spot/SpotOrderBookView";
import { buildCompactMarketSlot, buildTradeSlots } from "./tradeSlots";

describe("buildCompactMarketSlot（SIGLA-1114）", () => {
  it("perp compact 走只读的 compact 盘口 adapter", () => {
    const slot = buildCompactMarketSlot("perp");
    expect(isValidElement(slot) && slot.type).toBe(CompactPerpOrderBook);
  });

  it("spot compact 盘口与 Trade 表单分处两页签 → 只读", () => {
    const slot = buildCompactMarketSlot("spot") as ReactElement<{ isReadOnly?: boolean }>;
    expect(slot.type).toBe(SpotOrderBookView);
    expect(slot.props.isReadOnly).toBe(true);
  });

  it("outcome 不在本票范围，回落到 desktop market 槽", () => {
    expect(buildCompactMarketSlot("outcome")).toBeUndefined();
  });
});

it.each(["perp", "spot", "outcome"] as const)("%s desktop 槽提供同一收藏条与 kind", (kind) => {
  const deps = {
    onDeposit: () => {},
    onInternalTransfer: () => {},
    onWithdraw: () => {},
    onSelectMarket: () => {},
  };
  const slot = buildTradeSlots(kind, deps).favoriteBar;
  expect(isValidElement(slot)).toBe(true);
  if (!isValidElement<{ currentKind: string; onSelectMarket: unknown }>(slot))
    throw new Error("favorite slot missing");
  expect(slot.type).toBe(FavoriteBar);
  expect(slot.props.currentKind).toBe(kind);
  expect(slot.props.onSelectMarket).toBe(deps.onSelectMarket);
});
