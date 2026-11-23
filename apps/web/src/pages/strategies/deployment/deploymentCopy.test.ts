import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { Deployment } from "@sigla/strategy";
import { PAUSE_REASON } from "@sigla/strategy/shell";

import { lifecycleFailure } from "../../../platform/strategy/strategyCopy";
import { pauseReasonLine, statusBanner } from "./deploymentCopy";
import { eventRow } from "./deploymentEvents";

// kill switch 暂停（SIGLA-2051）：所有者在 Bot 里拉下「Stop bot trading」，全部实盘部署暂停——未成交的开仓单已由 strategy 撤掉，
// 持仓与离场单不动；拉着时恢复被拒（409 KILL_SWITCH）。文案照稿 web-deployment「paused-killswitch」，稿里「撤单也被拦、开仓单
// 还挂着」是本票之前的行为，改成已撤。

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

const PAUSED = {
  mode: "live",
  status: "paused",
  pauseReason: "kill_switch",
  config: { coin: "BTC", interval: "4h" },
} as unknown as Deployment;

describe("kill switch 暂停的文案", () => {
  it("部署行与页头胶囊的原因", () => {
    expect(i18n._(PAUSE_REASON.kill_switch)).toBe("Bot trading stopped");
    expect(pauseReasonLine(i18n, "kill_switch", null)).toBe("Bot trading stopped (kill switch)");
  });

  it("横幅：bot 交易已停止，持仓与离场单不动、开仓单已撤；去 Bot 设置重新开启", () => {
    expect(statusBanner(i18n, PAUSED, [], null)).toEqual({
      tone: "warning",
      title: "Paused: bot trading is stopped",
      body: "Turn bot trading back on, then resume on your phone.",
      tips: [
        "Stop bot trading is on in Bot settings.",
        "Unfilled entry orders were canceled.",
        "Your position and exit orders are untouched.",
      ],
      links: ["bot_settings"],
    });
  });

  it("恢复被拒（409 KILL_SWITCH）", () => {
    expect(
      lifecycleFailure(i18n, {
        code: "KILL_SWITCH",
        issues: [],
        definitionIssues: [],
        failure: null,
        retryAfterSeconds: null,
        archiveStale: false,
      }),
    ).toBe("Bot trading is stopped. Turn it back on, then resume on your phone.");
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
    expect(statusBanner(i18n, RUNNING, events, null)).toEqual({
      tone: "muted",
      title: "Waiting for market data",
      body: "The next candle hasn’t arrived yet. It picks up again once it does.",
      tips: [
        "Nothing is evaluated or traded while it waits. Your position and exit orders stay in place.",
      ],
      links: [],
    });
    expect(statusBanner(i18n, RUNNING, [], null)).toBeNull();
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
  const versionLabel = () => "v1";

  it("有规则名：标题带名字", () => {
    expect(eventRow(i18n, event, PAUSED, versionLabel, () => "Tighten after a big run")).toEqual({
      tone: "muted",
      title: "Rule alert · Tighten after a big run",
      body: null,
    });
  });

  it("没有规则名：只写 Rule alert", () => {
    expect(eventRow(i18n, event, PAUSED, versionLabel, () => null)).toEqual({
      tone: "muted",
      title: "Rule alert",
      body: null,
    });
  });
});
