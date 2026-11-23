import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { Deployment } from "@sigla/strategy";
import { PAUSE_REASON } from "@sigla/strategy/shell";

import { eventRow } from "./deploymentEventRows";
import { lifecycleFailure, resumeCautionNote, statusBanner } from "./statusBannerCopy";

// kill switch 暂停（SIGLA-2051）：所有者在 Bot 里拉下「Stop bot trading」，全部实盘部署暂停——未成交的开仓单已由 strategy 撤掉，
// 持仓与离场单不动；拉着时恢复被拒（409 KILL_SWITCH）。文案照稿 mobile-deployment「paused-killswitch」；横幅按钮去 Trading limits
// 页顶部的开关解除（SIGLA-2343）。

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

const PAUSED = {
  mode: "live",
  status: "paused",
  pauseReason: "kill_switch",
  config: { coin: "BTC", interval: "4h" },
} as unknown as Deployment;

describe("kill switch 暂停的文案", () => {
  it("部署行的原因", () => {
    expect(i18n._(PAUSE_REASON.kill_switch)).toBe("Bot trading stopped");
  });

  it("横幅：bot 交易已停止，开仓单已撤，持仓与离场单不动；按钮去 Trading limits 解除", () => {
    expect(statusBanner(i18n, PAUSED, [])).toEqual({
      tone: "warning",
      title: "Bot trading stopped (kill switch)",
      body: "Position and exit orders stay on Hyperliquid.",
      detail:
        "Every live deployment pauses when bot trading is stopped. Unfilled entry orders were cancelled; your position and exit orders stay on Hyperliquid. Turn bot trading back on, then resume.",
      action: { kind: "trading_limits", label: "Trading limits" },
    });
  });

  it("恢复前的提醒与被拒（409 KILL_SWITCH）", () => {
    expect(resumeCautionNote(i18n, { kind: "resume", caution: "kill_switch" })).toBe(
      "Turn bot trading back on to resume.",
    );
    expect(
      lifecycleFailure(i18n, {
        code: "KILL_SWITCH",
        issues: [],
        definitionIssues: [],
        failure: null,
        retryAfterSeconds: null,
        archiveStale: false,
      }),
    ).toBe("Bot trading is stopped. Turn it back on to resume.");
  });
});

// 连续拒单暂停（Codex 审查 A2-4，同 web）：看最近一条 rejected_signal——原因全是风控限额代码 = 被自己的交易限额挡下，去 Trading
// limits；否则是交易所拒单，带上 HL 原话。
describe("连续拒单暂停的横幅按实际原因写", () => {
  const REJECTED = { ...PAUSED, pauseReason: "rejections" } as unknown as Deployment;
  const rejected = (reasons: string[]) => [{ kind: "rejected_signal", time: 1, reasons }] as never;

  it("风控限额挡下：说交易限额，按钮去 Trading limits", () => {
    const banner = statusBanner(i18n, REJECTED, rejected(["daily_notional_limit"]));
    expect(banner?.body).toBe("Your trading limits blocked the last orders.");
    expect(banner?.detail).not.toContain("margin");
    expect(banner?.action).toEqual({ kind: "trading_limits", label: "Trading limits" });
  });

  it("交易所拒单：带上 HL 原话，不给 Trading limits", () => {
    const banner = statusBanner(i18n, REJECTED, rejected(["Insufficient margin to place order."]));
    expect(banner?.body).toBe("Hyperliquid rejected the last orders.");
    expect(banner?.detail).toContain("Last rejection: Insufficient margin to place order.");
    expect(banner?.action).toBeNull();
  });

  it("没找到拒单事件：保持原来的通用说明", () => {
    const banner = statusBanner(i18n, REJECTED, []);
    expect(banner?.body).toBe("Hyperliquid rejected the last orders.");
    expect(banner?.detail).toContain("often for lack of margin");
    expect(banner?.action).toBeNull();
  });
});

// SIG-220 / SIG-221：运行中卡在等行情的横幅；写失败时 HL 账户读额度用完、归档落后的一句
describe("等行情与限流", () => {
  const RUNNING = {
    ...PAUSED,
    status: "running",
    pauseReason: null,
    cursor: 2_000,
  } as unknown as Deployment;
  const events = [
    { kind: "bars_missing", time: 5_000, from: 3_000, to: 4_000, waiting: true },
  ] as never;
  const info = (code: string, extra: { retryAfterSeconds?: number; archiveStale?: boolean }) => ({
    code,
    issues: [],
    definitionIssues: [],
    failure: null,
    retryAfterSeconds: extra.retryAfterSeconds ?? null,
    archiveStale: extra.archiveStale ?? false,
  });

  it("运行中、游标没到等的那根：横幅说在等行情；没在等就不出横幅", () => {
    expect(statusBanner(i18n, RUNNING, events)).toEqual({
      tone: "neutral",
      title: "Waiting for market data",
      body: "The next candle hasn’t arrived yet. It picks up again once it does.",
      detail:
        "Nothing is evaluated or traded while it waits. Your position and exit orders stay in place.",
      action: null,
    });
    expect(statusBanner(i18n, RUNNING, [])).toBeNull();
  });

  it("HL 忙给秒数；归档落后说落后，不说没有行情", () => {
    expect(lifecycleFailure(i18n, info("ACCOUNT_READ_BUSY", { retryAfterSeconds: 30 }))).toBe(
      "Hyperliquid is busy. Try again in 30s.",
    );
    expect(lifecycleFailure(i18n, info("ACCOUNT_READ_BUSY", {}))).toBe(
      "Hyperliquid is busy. Try again in a moment.",
    );
    expect(lifecycleFailure(i18n, info("NO_MARKET_DATA", { archiveStale: true }))).toBe(
      "Market data is behind. Try again in a moment.",
    );
    expect(lifecycleFailure(i18n, info("NO_MARKET_DATA", {}))).toBe(
      "There’s no market data for this coin yet.",
    );
  });
});

// 2026-11-23 策略稿裁决 #11：规则的 Notify 动作在 Events 里出「Rule alert」行，中性色，标题带规则名（找不到名字只写 Rule alert）
describe("Rule alert 行", () => {
  const event = { kind: "rule_notification", time: 1, ruleId: "tighten" } as const;

  it("有规则名带名字，没有只写 Rule alert", () => {
    expect(
      eventRow(
        i18n,
        event,
        () => "v1",
        () => "Tighten after a big run",
      ),
    ).toMatchObject({
      icon: "notifications-outline",
      color: "mutedForeground",
      title: "Rule alert · Tighten after a big run",
      text: null,
    });
    expect(
      eventRow(
        i18n,
        event,
        () => "v1",
        () => null,
      )?.title,
    ).toBe("Rule alert");
  });
});
