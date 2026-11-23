import { i18n } from "@lingui/core";
import { beforeEach, describe, expect, it } from "vitest";

import { orderStatusLabel, orderStatusReason } from "./orderStatusText";

beforeEach(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

describe("orderStatusText", () => {
  it("主状态按官方口径逐项出英文", () => {
    expect(orderStatusLabel("Open", i18n)).toBe("Open");
    expect(orderStatusLabel("Partially Filled", i18n)).toBe("Partially Filled");
    expect(orderStatusLabel("Margin Canceled", i18n)).toBe("Margin Canceled");
    expect(orderStatusLabel("Rejected", i18n)).toBe("Rejected");
  });

  it("已知细分原因给 tooltip 说明，未知原因带上 HL 原值", () => {
    expect(orderStatusReason("marginCanceled", i18n)).toBe("Canceled due to insufficient margin.");
    expect(orderStatusReason("brandNewStatus", i18n)).toBe(
      "Status reported by Hyperliquid: brandNewStatus",
    );
  });
});
