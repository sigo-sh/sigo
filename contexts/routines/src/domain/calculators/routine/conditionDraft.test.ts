import { describe, expect, it } from "vitest";

import type { ConnectorChoice } from "../../value-objects/routine/connectorFacts";
import { type ConditionTrigger } from "../../value-objects/routine/trigger";
import {
  calendarConditionConnections,
  calendarIdsOf,
  conditionOf,
  conditionTriggerOf,
  defaultConditionDraft,
  defaultConditionTriggerDraft,
  draftOfCondition,
  draftOfConditionTrigger,
  emailConditionConnections,
  emailSendersOf,
  withKind,
} from "./conditionDraft";

// 风控巡检模板的条件触发器（核心的 `RISK_WATCH_TEMPLATE.routine.trigger`；模板常量归核心，这里只要一份同形的多条件触发器）
const RISK_WATCH_TRIGGER: ConditionTrigger = {
  type: "condition",
  v: 1,
  intervalMin: 15,
  conditions: [
    { kind: "liquidation_distance", v: 1, target: { scope: "held" }, thresholdPct: "10" },
    { kind: "margin_ratio", v: 1, threshold: "0.8" },
  ],
};

describe("条件触发器草稿 ↔ ConditionTrigger", () => {
  it("风控巡检的四条默认条件往返不变", () => {
    const trigger = RISK_WATCH_TRIGGER;
    expect(conditionTriggerOf(draftOfConditionTrigger(trigger))).toEqual(trigger);
  });

  it("价格穿越：价格必须 > 0 的规范十进制；全角 / 逗号小数点规范化", () => {
    const draft = { ...defaultConditionDraft("price_cross"), price: "60000" };
    expect(conditionOf(draft)).toEqual({
      kind: "price_cross",
      v: 1,
      coin: "BTC",
      direction: "above",
      price: "60000",
    });
    expect(conditionOf({ ...draft, price: "0" })).toBeNull();
    expect(conditionOf({ ...draft, price: "1e5" })).toBeNull();
    expect(conditionOf({ ...draft, price: "" })).toBeNull();
    expect(conditionOf({ ...draft, price: "59999，5" })).toMatchObject({ price: "59999.5" });
    expect(conditionOf({ ...draft, coin: "  " })).toBeNull();
  });

  it("各 kind 的范围与服务端同口径", () => {
    const liq = defaultConditionDraft("liquidation_distance");
    expect(conditionOf({ ...liq, thresholdPct: "100" })).toBeNull();
    const margin = defaultConditionDraft("margin_ratio");
    expect(conditionOf({ ...margin, marginThreshold: "1" })).toMatchObject({ threshold: "1" });
    expect(conditionOf({ ...margin, marginThreshold: "1.01" })).toBeNull();
    const funding = defaultConditionDraft("funding_rate");
    expect(conditionOf({ ...funding, hourlyRatePct: "4" })).not.toBeNull();
    expect(conditionOf({ ...funding, hourlyRatePct: "4.0001" })).toBeNull();
    const change = defaultConditionDraft("position_change");
    expect(conditionOf(change)).toEqual({
      kind: "position_change",
      v: 1,
      target: { scope: "all" },
    });
    expect(conditionOf({ ...change, sizeChangePct: "abc" })).toBeNull();
  });

  it("切 kind 只换范围：仓位异动收 coin / all，其余收 coin / held", () => {
    const change = withKind(defaultConditionDraft("liquidation_distance"), "position_change");
    expect(change.scope).toBe("all");
    expect(withKind(change, "funding_rate").scope).toBe("held");
  });

  it("条件数 1~5", () => {
    const one = { ...defaultConditionTriggerDraft().conditions[0]!, price: "1" };
    expect(conditionTriggerOf({ intervalMin: 5, conditions: [] })).toBeNull();
    expect(conditionTriggerOf({ intervalMin: 5, conditions: Array(5).fill(one) })).not.toBeNull();
    expect(conditionTriggerOf({ intervalMin: 5, conditions: Array(6).fill(one) })).toBeNull();
  });
});

describe("日程临近草稿（ADR-0297 §3）", () => {
  const CONNECTION = "11111111-2222-4333-8444-555555555555";
  const draft = { ...defaultConditionDraft("calendar_upcoming"), connectionId: CONNECTION };

  it("缺省：primary、15 分钟、只算已接受或本人组织、跳过全天，往返不变", () => {
    const condition = conditionOf(draft);
    expect(condition).toEqual({
      kind: "calendar_upcoming",
      v: 1,
      connectionId: CONNECTION,
      calendarIds: ["primary"],
      leadMin: 15,
      acceptedOnly: true,
      attendees: "any",
      skipAllDay: true,
    });
    const trigger = conditionTriggerOf({ intervalMin: 15, conditions: [draft] });
    expect(trigger).not.toBeNull();
    expect(conditionTriggerOf(draftOfConditionTrigger(trigger!))).toEqual(trigger);
  });

  it("没选连接 / 提前量越界或非整数 → null", () => {
    expect(conditionOf({ ...draft, connectionId: "" })).toBeNull();
    expect(conditionOf({ ...draft, leadMin: "4" })).toBeNull();
    expect(conditionOf({ ...draft, leadMin: "1441" })).toBeNull();
    expect(conditionOf({ ...draft, leadMin: "15.5" })).toBeNull();
    expect(conditionOf({ ...draft, leadMin: "1440" })).not.toBeNull();
  });

  it("提前量小于检查间隔 → 触发器 null", () => {
    expect(conditionTriggerOf({ intervalMin: 30, conditions: [draft] })).toBeNull();
    expect(
      conditionTriggerOf({ intervalMin: 30, conditions: [{ ...draft, leadMin: "30" }] }),
    ).not.toBeNull();
  });

  it("日历 id：逗号 / 空白分隔，1~5 个，不重复，只收标识字符", () => {
    expect(calendarIdsOf("primary, team@group.calendar.google.com")).toEqual([
      "primary",
      "team@group.calendar.google.com",
    ]);
    expect(calendarIdsOf("  ")).toBeNull();
    expect(calendarIdsOf("a,a")).toBeNull();
    expect(calendarIdsOf("a b c d e f")).toBeNull();
    expect(calendarIdsOf("<x>")).toBeNull();
  });

  it("可选连接：Google Calendar、没断开、对这个 bot 至少只读", () => {
    const view = (connectionId: string, patch: Record<string, unknown>) =>
      ({
        connectionId,
        connectorId: "google_calendar",
        status: "active",
        grants: [{ botId: "b1", level: "read" }],
        ...patch,
      }) as ConnectorChoice;
    const choices = calendarConditionConnections(
      [
        view("ok", {}),
        view("off", { grants: [{ botId: "b1", level: "off" }] }),
        view("other-bot", { grants: [{ botId: "b2", level: "read" }] }),
        view("gone", { status: "disconnected" }),
        view("gmail", { connectorId: "gmail" }),
      ],
      "b1",
    );
    expect(choices.map((item) => item.connectionId)).toEqual(["ok"]);
  });
});

describe("收到邮件草稿（ADR-0297 §4）", () => {
  const CONNECTION = "11111111-2222-4333-8444-555555555555";
  const draft = { ...defaultConditionDraft("email_received"), connectionId: CONNECTION };

  it("缺省 DKIM 对齐与只看收件箱都开；白名单空 → null（必填）", () => {
    expect(draft).toMatchObject({ requireDkimAligned: true, inboxOnly: true, senders: "" });
    expect(conditionOf(draft)).toBeNull();
  });

  it("白名单规范化：转小写、去掉域名前的 @，往返不变", () => {
    const condition = conditionOf({
      ...draft,
      senders: "Binance.com, @OKX.com; desk@Broker.example",
    });
    expect(condition).toEqual({
      kind: "email_received",
      v: 1,
      connectionId: CONNECTION,
      senders: ["binance.com", "okx.com", "desk@broker.example"],
      requireDkimAligned: true,
      inboxOnly: true,
    });
    expect(conditionOf(draftOfCondition(condition!))).toEqual(condition);
  });

  it("白名单 1~20 项、不重复、只收邮箱或域名", () => {
    expect(emailSendersOf("a.com b.com")).toEqual(["a.com", "b.com"]);
    expect(emailSendersOf("a.com, A.com")).toBeNull();
    expect(emailSendersOf("*")).toBeNull();
    expect(emailSendersOf("binance")).toBeNull();
    expect(
      emailSendersOf(Array.from({ length: 21 }, (_, index) => `s${String(index)}.io`).join(",")),
    ).toBeNull();
    expect(conditionOf({ ...draft, senders: "binance.com", connectionId: "" })).toBeNull();
  });

  it("可选连接：Gmail、没断开、对这个 bot 至少只读", () => {
    const view = (connectionId: string, patch: Record<string, unknown>) =>
      ({
        connectionId,
        connectorId: "gmail",
        status: "active",
        grants: [{ botId: "b1", level: "read" }],
        ...patch,
      }) as ConnectorChoice;
    const choices = emailConditionConnections(
      [
        view("ok", {}),
        view("off", { grants: [{ botId: "b1", level: "off" }] }),
        view("gone", { status: "disconnected" }),
        view("cal", { connectorId: "google_calendar" }),
      ],
      "b1",
    );
    expect(choices.map((item) => item.connectionId)).toEqual(["ok"]);
  });
});
