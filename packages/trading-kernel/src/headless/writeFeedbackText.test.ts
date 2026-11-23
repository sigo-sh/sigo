import { i18n } from "@lingui/core";
import { beforeEach, describe, expect, it } from "vitest";

import {
  ALL_ORDERS_CANCELED,
  CANCELING_ALL_ORDERS,
  CANCELING_ORDER,
  formatReject,
  ORDER_CANCELED,
  orderSubmittedMessage,
} from "./writeFeedbackText";

beforeEach(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

describe("orderSubmittedMessage", () => {
  it("TWAP 用 TWAP order submitted，其余下单用 Order submitted", () => {
    i18n.load("en-US", {});
    i18n.activate("en-US");

    expect(orderSubmittedMessage("twap", i18n)).toBe("TWAP order submitted");
    expect(orderSubmittedMessage("scale", i18n)).toBe("Order submitted");
    expect(orderSubmittedMessage("market", i18n)).toBe("Order submitted");
  });

  it("trailingStop 用 Trailing stop order submitted", () => {
    i18n.load("en-US", {});
    i18n.activate("en-US");

    expect(orderSubmittedMessage("trailingStop", i18n)).toBe("Trailing stop order submitted");
  });
});

describe("撤单反馈公共句", () => {
  it("两壳同一套 en-US 文案（对齐 HL 官方 toast）", () => {
    expect(i18n._(CANCELING_ORDER)).toBe("Canceling");
    expect(i18n._(ORDER_CANCELED)).toBe("Canceled order");
    expect(i18n._(CANCELING_ALL_ORDERS)).toBe("Canceling all orders…");
    expect(i18n._(ALL_ORDERS_CANCELED)).toBe("All orders canceled.");
  });
});

describe("formatReject", () => {
  it("agentInvalid 拒单给出明确的重新授权动作", () => {
    i18n.load("en-US", {});
    i18n.activate("en-US");

    expect(formatReject("order 0: Agent is invalid or expired", i18n)).toBe(
      "Your trading agent is no longer valid. Re-authorize to continue.",
    );
  });

  it.each([
    ["Insufficient margin to place order. asset=4", "Insufficient margin to place order."],
    ["Price must be divisible by tick size. asset=4", "Price must be divisible by tick size."],
    ["Order must have minimum value of $10. asset=4", "Order must have minimum value of $10."],
    [
      "Order price cannot be more than 80% away from the reference price asset=4",
      "Order price cannot be more than 80% away from the reference price",
    ],
    [
      "Reduce only order would increase position. asset=4",
      "Reduce only order would increase position.",
    ],
  ])("清洗协议尾巴后原样透出 HL 拒单 `%s`", (raw, expected) => {
    i18n.load("en-US", {});
    i18n.activate("en-US");

    expect(formatReject(raw, i18n)).toBe(expected);
  });

  it("未知拒单保留 HL 原文", () => {
    i18n.load("en-US", {});
    i18n.activate("en-US");

    expect(formatReject("A new HL rejection", i18n)).toBe("A new HL rejection");
  });

  it("expiresAfter 过期（Transaction Delay Protection）投影为可读文案，不透出原文", () => {
    i18n.load("en-US", {});
    i18n.activate("en-US");

    expect(formatReject("order 0: Action already expired", i18n)).toBe(
      "The exchange did not accept this action within 15 seconds, so it expired. Check your connection and try again.",
    );
  });

  it("已知 HTTP 429 transport 串投影为稳定文案", () => {
    expect(formatReject("429 Too Many Requests - null", i18n)).toBe("Rate limited");
  });

  it("IOC 零成交改写为可操作建议，且不带通用拒单前缀", () => {
    expect(
      formatReject("Order could not immediately match against any resting orders.", i18n),
    ).toBe("Order could not match against any resting orders. Consider increasing max slippage.");
  });

  it("ALO/post-only 穿价被拒（下单路径）剥 bbo 尾巴后补句点，与官方逐字一致（SIGLA-1266）", () => {
    expect(
      formatReject(
        "Post only order would have immediately matched, bbo was 0.003689@0.003696. asset=10000",
        i18n,
      ),
    ).toBe("Post only order would have immediately matched.");
  });

  it("改单路径同一拒单只剥 bbo 尾巴，不整句改写（官方只剥不改写）", () => {
    expect(
      formatReject(
        "Error placing new order during modify: Post only order would have immediately matched, bbo was 0.003689@0.003696.",
        i18n,
      ),
    ).toBe("Error placing new order during modify: Post only order would have immediately matched");
  });
});
