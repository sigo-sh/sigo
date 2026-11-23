import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";

import type { PhoneSignPending } from "@sigla/users";

import { describePhoneRequest, phoneRequestAction } from "./phoneRequestView";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

const base: PhoneSignPending = {
  requestId: "r",
  kind: "withdraw",
  expiresAt: 0,
  status: "waiting",
  summary: [],
  computers: [],
};

describe("手机待签请求展示投影", () => {
  it("提现：金额补到两位小数，地址原样，网络 Arbitrum", () => {
    const view = describePhoneRequest(i18n, {
      ...base,
      summary: [{ type: "withdraw", destination: "0xabc", amount: "500" }],
    });
    expect(view.action).toBe("withdraw");
    expect(view.rows).toEqual([
      { label: "Request", value: "Withdraw" },
      { label: "Amount", value: "500.00 USDC" },
      { label: "To", value: "0xabc" },
      { label: "Network", value: "Arbitrum" },
    ]);
  });

  it("金额小数位多于两位时不截断", () => {
    const view = describePhoneRequest(i18n, {
      ...base,
      summary: [{ type: "withdraw", destination: "0xabc", amount: "0.123456" }],
    });
    expect(view.rows).toContainEqual({ label: "Amount", value: "0.123456 USDC" });
  });

  it("撤销 API wallet（SIGLA-1394）：只列名字，不把零地址当成目标地址展示", () => {
    const view = describePhoneRequest(i18n, {
      ...base,
      kind: "revokeAgent",
      summary: [
        {
          type: "approveAgent",
          agentAddress: "0x0000000000000000000000000000000000000000",
          agentName: "my-script",
          validUntil: 1795000000000,
        },
      ],
    });
    expect(view.action).toBe("remove-api-wallet");
    expect(view.rows).toEqual([
      { label: "Request", value: "Remove API wallet" },
      { label: "API wallet", value: "my-script" },
    ]);
  });

  it("撤销设备：一台 ⇒ logout-device，多台 ⇒ logout-all", () => {
    const computer = {
      agentName: "sigla-p4n8wd",
      label: "Chrome on Windows",
      client: "web" as const,
    };
    const one = { ...base, kind: "revokeDevice" as const, computers: [computer] };
    expect(phoneRequestAction(one)).toBe("logout-device");
    expect(describePhoneRequest(i18n, one).rows).toEqual([
      { label: "Request", value: "Log out" },
      { label: "Computer", value: "Chrome on Windows · Web" },
      { label: "Trading key", value: "sigla-p4n8wd" },
    ]);
    const many = {
      ...one,
      computers: [computer, { ...computer, agentName: "x", client: "desktop" as const }],
    };
    expect(phoneRequestAction(many)).toBe("logout-all");
  });

  it("开启交易：带 builder fee 上限", () => {
    const view = describePhoneRequest(i18n, {
      ...base,
      kind: "enableTrading",
      summary: [
        {
          type: "approveAgent",
          agentAddress: "0x3c91aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaab07e",
          agentName: "sigla-k7q2mx",
          validUntil: null,
        },
        { type: "approveBuilderFee", maxFeeRate: "0.05%", builder: "0xb" },
      ],
    });
    expect(view.rows).toContainEqual({
      label: "Builder fee",
      value: "Up to 0.05% of filled notional",
    });
    expect(view.rows).toContainEqual({ label: "Trading key", value: "sigla-k7q2mx · 0x3c91…b07e" });
  });

  it("bot 委托授权（SIGLA-1830）：允许 / 续期带 key 与期限，停用只列 key 名", () => {
    const summary = {
      type: "botDelegation" as const,
      grant: "activate" as const,
      master: "0x" + "cc".repeat(20),
      agentAddress: "0x3c9100000000000000000000000000000000b07e",
      agentName: "sigla-bot",
      validUntil: Date.UTC(2027, 0, 29),
    };
    const allow = { ...base, kind: "botDelegation" as const, summary: [summary] };
    expect(phoneRequestAction(allow)).toBe("bot-allow");
    expect(describePhoneRequest(i18n, allow).rows).toEqual([
      { label: "Request", value: "Allow bots to trade" },
      { label: "Trading key", value: "sigla-bot · 0x3c91…b07e" },
      { label: "Valid until", value: "Jan 29, 2027" },
    ]);
    expect(phoneRequestAction({ ...allow, summary: [{ ...summary, grant: "rotate" }] })).toBe(
      "bot-renew",
    );
    const off = { ...allow, summary: [{ ...summary, grant: "revoke" as const }] };
    expect(phoneRequestAction(off)).toBe("bot-off");
    expect(describePhoneRequest(i18n, off).rows).toEqual([
      { label: "Request", value: "Turn off bot trading" },
      { label: "Trading key", value: "sigla-bot" },
    ]);
  });
});
