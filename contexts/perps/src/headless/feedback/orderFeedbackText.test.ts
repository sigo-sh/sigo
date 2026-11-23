import { i18n } from "@lingui/core";
import { beforeEach, describe, expect, it } from "vitest";

import { formatOrderFeedback } from "./orderFeedbackText";

beforeEach(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

describe("formatOrderFeedback", () => {
  it.each([
    ["buy", "bought"],
    ["sell", "sold"],
  ] as const)("%s 成交文案与 HL 的 %s 语义一致", (side, action) => {
    i18n.load("en-US", {});
    i18n.activate("en-US");

    expect(
      formatOrderFeedback(
        {
          status: "accepted",
          finality: "filled",
          tone: "success",
          code: "open.filled",
          params: { coin: "ETH", side, size: "0.01", reqSize: "0.01", avgPx: "1933.8" },
        },
        i18n,
      ),
    ).toBe(`0.01 ETH ${action} at average price $1933.8`);
  });

  it("挂单与缺明细受理文案各自保留事实边界", () => {
    i18n.load("en-US", {});
    i18n.activate("en-US");

    expect(
      formatOrderFeedback(
        {
          status: "accepted",
          finality: "working",
          tone: "success",
          code: "open.resting",
          params: {},
        },
        i18n,
      ),
    ).toBe("Limit order placed.");
    expect(
      formatOrderFeedback(
        {
          status: "accepted",
          finality: "working",
          tone: "success",
          code: "open.accepted",
          params: {},
        },
        i18n,
      ),
    ).toBe("Order accepted");
  });

  it("成交数量与均价去掉 HL 原串尾零（官方 `58 JUP`，SIGLA-1070）", () => {
    i18n.load("en-US", {});
    i18n.activate("en-US");

    expect(
      formatOrderFeedback(
        {
          status: "accepted",
          finality: "filled",
          tone: "success",
          code: "open.partial",
          params: { coin: "JUP", side: "buy", size: "59.0", reqSize: "100", avgPx: "0.339660" },
        },
        i18n,
      ),
    ).toBe("59 JUP bought at average price $0.33966");
  });

  it("Scale 全挂上为 Limit order placed.，部分受理沿用 partial 口径", () => {
    expect(
      formatOrderFeedback(
        {
          status: "accepted",
          finality: "working",
          tone: "success",
          code: "scale.placed",
          params: { count: "3", total: "3" },
        },
        i18n,
      ),
    ).toBe("Limit order placed.");
    expect(
      formatOrderFeedback(
        {
          status: "accepted",
          finality: "working",
          tone: "warning",
          code: "scale.placed",
          params: { count: "2", total: "3" },
        },
        i18n,
      ),
    ).toBe("Order was partially accepted. Check your open orders.");
  });

  it("TWAP 启动终态为 TWAP order sent", () => {
    expect(
      formatOrderFeedback(
        {
          status: "accepted",
          finality: "working",
          tone: "success",
          code: "twap.started",
          params: { twapId: "7" },
        },
        i18n,
      ),
    ).toBe("TWAP order sent");
  });

  it("Trailing 平仓受理终态逐字对齐官方 trailing.stop.order.sent", () => {
    expect(
      formatOrderFeedback(
        {
          status: "accepted",
          finality: "working",
          tone: "success",
          code: "trailing.placed",
          params: { coin: "ETH" },
        },
        i18n,
      ),
    ).toBe("Trailing stop order sent");
  });

  it("部分受理与未知终态由闭合 code 渲染", () => {
    expect(
      formatOrderFeedback(
        {
          status: "accepted",
          finality: "working",
          tone: "warning",
          code: "submission.partial",
          params: {},
        },
        i18n,
      ),
    ).toBe("Order was partially accepted. Check your open orders.");
    expect(
      formatOrderFeedback(
        {
          status: "accepted",
          finality: "working",
          tone: "warning",
          code: "submission.unknown",
          params: {},
        },
        i18n,
      ),
    ).toBe("Order result is unknown. Check your open orders and history.");
  });

  it.each([
    ["sl", "market", "Stop market order placed."],
    ["sl", "limit", "Stop limit order placed."],
    ["tp", "market", "Take market order placed."],
    ["tp", "limit", "Take limit order placed."],
  ] as const)("条件单 %s/%s 由描述符参数区分文案", (tpsl, execution, message) => {
    expect(
      formatOrderFeedback(
        {
          status: "accepted",
          finality: "working",
          tone: "success",
          code: "trigger.placed",
          params: { tpsl, execution },
        },
        i18n,
      ),
    ).toBe(message);
  });

  it("未发出（离线 / 写口未就绪 / preDispatch）与拒单文案分开：告诉用户可以放心重试", () => {
    expect(
      formatOrderFeedback(
        {
          status: "notSent",
          finality: "failed",
          tone: "error",
          code: "submission.offline",
          params: {},
        },
        i18n,
      ),
    ).toBe("No network connection. Your order was not sent.");
    expect(
      formatOrderFeedback(
        {
          status: "notSent",
          finality: "failed",
          tone: "error",
          code: "submission.notSent",
          params: {},
        },
        i18n,
      ),
    ).toBe("Your order was not sent. Please try again.");
    expect(
      formatOrderFeedback(
        {
          status: "notSent",
          finality: "failed",
          tone: "error",
          code: "submission.notSent",
          params: { error: "User rejected signing" },
        },
        i18n,
      ),
    ).toBe("Your order was not sent: User rejected signing");
  });

  it("builder 撤销与 HL 拒单原文分别渲染", () => {
    expect(
      formatOrderFeedback(
        {
          status: "rejected",
          finality: "failed",
          tone: "error",
          code: "builder.unapproved",
          params: { error: "Builder fee has not been approved." },
        },
        i18n,
      ),
    ).toMatch(/^Builder fee authorization is no longer valid/);
    expect(
      formatOrderFeedback(
        {
          status: "rejected",
          finality: "failed",
          tone: "error",
          code: "error",
          params: { error: "Order must have minimum value of $10. asset=4" },
        },
        i18n,
      ),
    ).toBe("Order must have minimum value of $10.");
  });

  it("当前 agent 失效给出重新授权动作，而非 HL 原文", () => {
    expect(
      formatOrderFeedback(
        {
          status: "rejected",
          finality: "failed",
          tone: "error",
          code: "agent.invalid",
          params: {
            error: "User or API Wallet 0x2222222222222222222222222222222222222222 does not exist.",
          },
        },
        i18n,
      ),
    ).toBe("Your trading agent is no longer valid. Re-authorize to continue.");
  });
});
