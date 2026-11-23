import { describe, expect, it } from "vitest";

import { webhookApprovalHeaderOf } from "./webhookApprovalModel";

// webhook 审批卡头（SIGLA-2445，ADR-0305 §6）：即时输出 → 卡头；坏形状不出卡头。

const OUTPUT = {
  status: "awaiting_approval",
  reasonCodes: ["routine_not_opted_in", "webhook_ticker_mismatch", "webhook_price_deviation"],
  // 建卡于 00:10:00（期限 − 5 min）
  deadline: "2026-10-31T00:15:00.000Z",
  webhook: {
    routineName: "TV alert",
    deliveryId: "dlv_1",
    receivedAt: "2026-10-31T00:09:48.000Z",
    signal: { ticker: "BINANCE:ETHUSDT.P", action: "buy", price: "50000" },
    deviationPct: "48.51",
  },
};

describe("webhookApprovalHeaderOf", () => {
  it("来件上下文 + 没过的校验（只取 webhook_* 理由，按闸序）+ 早于本卡的秒数", () => {
    expect(webhookApprovalHeaderOf(OUTPUT)).toEqual({
      routineName: "TV alert",
      receivedAt: "2026-10-31T00:09:48.000Z",
      secondsBeforeCard: 12,
      ticker: "BINANCE:ETHUSDT.P",
      action: "buy",
      price: "50000",
      deviationPct: "48.51",
      failedChecks: ["webhook_ticker_mismatch", "webhook_price_deviation"],
    });
  });

  it("信号字段缺省 → null；Routine 已删 → routineName null", () => {
    expect(
      webhookApprovalHeaderOf({
        ...OUTPUT,
        webhook: { ...OUTPUT.webhook, routineName: null, signal: {}, deviationPct: null },
      }),
    ).toMatchObject({
      routineName: null,
      ticker: null,
      action: null,
      price: null,
      deviationPct: null,
    });
  });

  it("不是 webhook 来件唤起的写 / 坏形状 → null", () => {
    const { webhook: _omitted, ...plain } = OUTPUT;
    expect(webhookApprovalHeaderOf(plain)).toBeNull();
    expect(
      webhookApprovalHeaderOf({ ...OUTPUT, webhook: { ...OUTPUT.webhook, receivedAt: "nope" } }),
    ).toBeNull();
    expect(
      webhookApprovalHeaderOf({ ...OUTPUT, webhook: { receivedAt: OUTPUT.webhook.receivedAt } }),
    ).toBeNull();
  });

  it("没有期限（闸内自动执行）→ 秒数为 null", () => {
    const { deadline: _omitted, ...auto } = OUTPUT;
    expect(webhookApprovalHeaderOf(auto)?.secondsBeforeCard).toBeNull();
  });
});
