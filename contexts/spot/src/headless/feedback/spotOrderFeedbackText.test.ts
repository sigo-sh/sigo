import { i18n } from "@lingui/core";
import { beforeEach, describe, expect, it } from "vitest";

import { formatSpotOrderFeedback } from "./spotOrderFeedbackText";

beforeEach(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

describe("formatSpotOrderFeedback", () => {
  it.each([
    ["buy", "bought"],
    ["sell", "sold"],
  ] as const)("spot 市价 %s 与官方同句式、价前不带 $、数量去尾零", (side, action) => {
    i18n.load("en-US", {});
    i18n.activate("en-US");

    expect(
      formatSpotOrderFeedback(
        {
          status: "accepted",
          finality: "filled",
          tone: "success",
          code: "spot.filled",
          params: { side, coin: "PURR", size: "3.0", avgPx: "4.6252" },
          errors: [],
        },
        i18n,
      ),
    ).toBe(`3 PURR ${action} at average price 4.6252`);
  });

  it("显式重查回读缺成交量 / 均价 ⇒ 退回通用受理文案，不拼空白数字", () => {
    i18n.load("en-US", {});
    i18n.activate("en-US");

    expect(
      formatSpotOrderFeedback(
        {
          status: "accepted",
          finality: "filled",
          tone: "success",
          code: "spot.filled",
          params: { side: "buy", coin: "PURR", size: "", avgPx: "" },
          errors: [],
        },
        i18n,
      ),
    ).toBe("Order accepted");
  });

  it.each([
    ["spot.resting", "success", "Limit order placed."],
    ["spot.scalePlaced", "success", "Limit order placed."],
    ["spot.scalePartial", "warning", "Order was partially accepted. Check your open orders."],
    ["spot.unknown", "warning", "Order result is unknown. Check your open orders and history."],
    [
      "spot.scaleUnknown",
      "warning",
      "Order result is unknown. Check your open orders and history.",
    ],
    ["spot.twapStarted", "success", "TWAP order sent"],
  ] as const)("%s 复用 perps 同一组 msgid", (code, tone, message) => {
    expect(
      formatSpotOrderFeedback(
        {
          status: "accepted",
          finality: "working",
          tone,
          code,
          params: { side: "buy", coin: "PURR" },
          errors: [],
        },
        i18n,
      ),
    ).toBe(message);
  });

  const spotError = (errors: readonly string[]) =>
    formatSpotOrderFeedback(
      {
        status: "rejected",
        finality: "failed",
        tone: "error",
        code: "spot.error",
        params: {},
        errors,
      },
      i18n,
    );

  it.each([
    ["spot.chasePlaced", [], "Chase order placed."],
    ["spot.offline", [], "No network connection. Your order was not sent."],
    ["spot.notSent", [], "Your order was not sent. Please try again."],
    ["spot.notSent", ["sign failed"], "Your order was not sent: sign failed"],
    ["spot.blocked", [], "Order conditions changed. Check the form."],
  ] as const)("ADR-0187 新增 %s 与 perps 同 msgid", (code, errors, message) => {
    expect(
      formatSpotOrderFeedback(
        { status: "notSent", finality: "failed", tone: "error", code, params: {}, errors },
        i18n,
      ),
    ).toBe(message);
  });

  it("spot IOC 未成交拒单映射成官方文案（SIGLA-1101 样本 A）", () => {
    expect(
      spotError(["Order could not immediately match against any resting orders. asset=10000"]),
    ).toBe("Order could not match against any resting orders. Consider increasing max slippage.");
  });

  it("spot ALO/post-only 穿价被拒剥 bbo 尾巴后补句点（SIGLA-1101 样本 B，SIGLA-1266 修正）", () => {
    expect(
      spotError([
        "Post only order would have immediately matched, bbo was 4.5795@4.6252. asset=10000",
      ]),
    ).toBe("Post only order would have immediately matched.");
  });

  it("spot Scale 多条拒单逐条清洗，归一后去重再拼接", () => {
    expect(
      spotError([
        "Insufficient spot balance asset=10000",
        "Insufficient spot balance asset=10001",
        "Post only order would have immediately matched, bbo was 4.5795@4.6252. asset=10000",
      ]),
    ).toBe("Insufficient spot balance; Post only order would have immediately matched.");
  });

  it("spot 拒单无原文降级 Order failed", () => {
    expect(spotError([])).toBe("Order failed");
  });
});
