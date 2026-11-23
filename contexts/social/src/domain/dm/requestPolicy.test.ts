// 消息请求的防垃圾规则（SIGLA-2138）：门槛、日额度、垃圾信号与分区。
import { describe, expect, it } from "vitest";

import {
  containsExternalLink,
  DM_NEW_ACCOUNT_MS,
  DM_REQUEST_DAILY_LIMIT,
  DM_REQUEST_NEW_ACCOUNT_DAILY_LIMIT,
  DM_REQUEST_USERNAME_AGE_MS,
  dmRequestDailyLimit,
  dmRequestGateSatisfied,
  dmRequestSpamSignal,
  requestFolderOf,
} from "./requestPolicy";

const NOW = Date.parse("2026-11-08T00:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();

describe("发请求门槛", () => {
  it("用户名满 24 小时放行；不满且没成交拒绝；不满但有过成交放行", () => {
    expect(
      dmRequestGateSatisfied({
        usernameAcquiredAt: ago(DM_REQUEST_USERNAME_AGE_MS),
        hasTraded: false,
        nowMs: NOW,
      }),
    ).toBe(true);
    expect(
      dmRequestGateSatisfied({
        usernameAcquiredAt: ago(DM_REQUEST_USERNAME_AGE_MS - 1),
        hasTraded: false,
        nowMs: NOW,
      }),
    ).toBe(false);
    expect(
      dmRequestGateSatisfied({ usernameAcquiredAt: ago(0), hasTraded: true, nowMs: NOW }),
    ).toBe(true);
  });

  it("事实读不到按不满足（fail closed）", () => {
    expect(dmRequestGateSatisfied({ usernameAcquiredAt: null, hasTraded: false, nowMs: NOW })).toBe(
      false,
    );
    expect(
      dmRequestGateSatisfied({ usernameAcquiredAt: "not-a-date", hasTraded: false, nowMs: NOW }),
    ).toBe(false);
  });
});

describe("日额度", () => {
  it("注册 7 天内 5 个 / 天，之后 20 个；创建时刻读不到按新账户收紧", () => {
    expect(dmRequestDailyLimit({ accountCreatedAt: ago(DM_NEW_ACCOUNT_MS - 1), nowMs: NOW })).toBe(
      DM_REQUEST_NEW_ACCOUNT_DAILY_LIMIT,
    );
    expect(dmRequestDailyLimit({ accountCreatedAt: ago(DM_NEW_ACCOUNT_MS), nowMs: NOW })).toBe(
      DM_REQUEST_DAILY_LIMIT,
    );
    expect(dmRequestDailyLimit({ accountCreatedAt: null, nowMs: NOW })).toBe(
      DM_REQUEST_NEW_ACCOUNT_DAILY_LIMIT,
    );
  });
});

describe("可能是垃圾", () => {
  it("被多人举报 > 带链接 > 新账户；都不满足 = 不是垃圾", () => {
    const old = ago(DM_NEW_ACCOUNT_MS);
    expect(
      dmRequestSpamSignal({
        accountCreatedAt: old,
        nowMs: NOW,
        reportedByOthers: true,
        containsLink: true,
      }),
    ).toBe("reported");
    expect(
      dmRequestSpamSignal({
        accountCreatedAt: old,
        nowMs: NOW,
        reportedByOthers: false,
        containsLink: true,
      }),
    ).toBe("link");
    expect(
      dmRequestSpamSignal({
        accountCreatedAt: ago(0),
        nowMs: NOW,
        reportedByOthers: false,
        containsLink: false,
      }),
    ).toBe("new_account");
    expect(
      dmRequestSpamSignal({
        accountCreatedAt: old,
        nowMs: NOW,
        reportedByOthers: false,
        containsLink: false,
      }),
    ).toBeNull();
  });

  it("带链接的请求：只认显式 scheme 与 www.（保守，不误判普通文本）", () => {
    expect(containsExternalLink("look https://t.me/scam")).toBe(true);
    expect(containsExternalLink("visit www.example.com now")).toBe(true);
    expect(containsExternalLink("btc 100k this week")).toBe(false);
    expect(containsExternalLink("my wallet is 0x" + "a".repeat(64))).toBe(false);
  });
});

describe("分区", () => {
  it("待接受的请求按垃圾信号进 requests / spam；已接受恒 primary", () => {
    expect(requestFolderOf("request", false)).toBe("requests");
    expect(requestFolderOf("request", true)).toBe("spam");
    expect(requestFolderOf("accepted", true)).toBe("primary");
    expect(requestFolderOf("accepted", false)).toBe("primary");
  });
});
