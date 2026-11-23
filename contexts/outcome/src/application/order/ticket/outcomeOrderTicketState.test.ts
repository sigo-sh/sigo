import { beforeEach, describe, expect, it } from "vitest";

import {
  dispatchOutcomeOrderTicket,
  markOutcomeOrderTicketAttempted,
  readOutcomeOrderTicketAttempts,
  seedOutcomeOrderTicketDraft,
} from "./outcomeOrderTicketState";

beforeEach(() => {
  seedOutcomeOrderTicketDraft({});
});

describe("outcome 下单票提交尝试位", () => {
  it("逐侧置位，互不影响", () => {
    markOutcomeOrderTicketAttempted("buy");
    expect(readOutcomeOrderTicketAttempts()).toEqual({ buy: true, sell: false });
  });

  it("切订单类型清零", () => {
    markOutcomeOrderTicketAttempted("buy");
    dispatchOutcomeOrderTicket({ type: "switchOrderType", orderType: "market" }, null);
    expect(readOutcomeOrderTicketAttempts()).toEqual({ buy: false, sell: false });
  });

  it("提交成功 / 重置（clearAfterSubmit）清零", () => {
    markOutcomeOrderTicketAttempted("sell");
    dispatchOutcomeOrderTicket({ type: "clearAfterSubmit" }, null);
    expect(readOutcomeOrderTicketAttempts()).toEqual({ buy: false, sell: false });
  });

  it("编辑草稿不清零（尝试后继续填，反馈保持亮着）", () => {
    markOutcomeOrderTicketAttempted("buy");
    dispatchOutcomeOrderTicket({ type: "enterSize", value: "5" }, null);
    expect(readOutcomeOrderTicketAttempts().buy).toBe(true);
  });
});
