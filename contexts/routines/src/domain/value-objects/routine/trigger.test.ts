import { ConditionKindSchema, ConditionSchema, type Condition } from "./condition";
import { CONDITION_KINDS } from "./routineEnums";
import { ProposalTriggerSchema, TriggerSchema } from "./trigger";

const PRICE: Condition = {
  kind: "price_cross",
  v: 1,
  coin: "BTC",
  direction: "above",
  price: "100000",
};
const LIQ: Condition = {
  kind: "liquidation_distance",
  v: 1,
  target: { scope: "held" },
  thresholdPct: "10",
};
const MARGIN: Condition = { kind: "margin_ratio", v: 1, threshold: "0.8" };
const FUNDING: Condition = {
  kind: "funding_rate",
  v: 1,
  target: { scope: "coin", coin: "ETH" },
  side: "adverse",
  hourlyRatePct: "0.01",
};
const POSITION: Condition = { kind: "position_change", v: 1, target: { scope: "all" } };
const CALENDAR: Condition = {
  kind: "calendar_upcoming",
  v: 1,
  connectionId: "11111111-2222-4333-8444-555555555555",
  calendarIds: ["primary", "team@group.calendar.google.com"],
  leadMin: 15,
  acceptedOnly: true,
  attendees: "any",
  skipAllDay: true,
};

const conditionTrigger = (conditions: unknown[], intervalMin: unknown = 5) => ({
  type: "condition",
  v: 1,
  intervalMin,
  conditions,
});

const scheduleTrigger = (overrides: Record<string, unknown> = {}) => ({
  type: "schedule",
  v: 1,
  cadence: "daily",
  time: "08:00",
  tz: "Europe/Berlin",
  ...overrides,
});

const accepts = (input: unknown) => TriggerSchema.safeParse(input).success;
const acceptsCondition = (input: unknown) => ConditionSchema.safeParse(input).success;

describe("ConditionSchema", () => {
  it.each([PRICE, LIQ, MARGIN, FUNDING, POSITION])("合法的 $kind 通过", (condition) => {
    expect(ConditionSchema.parse(condition)).toEqual(condition);
  });

  it("价格必须 > 0", () => {
    expect(acceptsCondition({ ...PRICE, price: "0" })).toBe(false);
    expect(acceptsCondition({ ...PRICE, price: "-1" })).toBe(false);
  });

  it("数值只收规范十进制字符串（挡 number、指数、NaN）", () => {
    expect(acceptsCondition({ ...PRICE, price: 100000 })).toBe(false);
    expect(acceptsCondition({ ...PRICE, price: "1e5" })).toBe(false);
    expect(acceptsCondition({ ...PRICE, price: "abc" })).toBe(false);
    expect(acceptsCondition({ ...PRICE, price: "007" })).toBe(false);
  });

  it("强平距离 ∈ (0, 100%)：两端都开", () => {
    expect(acceptsCondition({ ...LIQ, thresholdPct: "0" })).toBe(false);
    expect(acceptsCondition({ ...LIQ, thresholdPct: "100" })).toBe(false);
    expect(acceptsCondition({ ...LIQ, thresholdPct: "99.99" })).toBe(true);
    expect(acceptsCondition({ ...LIQ, thresholdPct: "0.01" })).toBe(true);
  });

  it("|funding| ≤ 4%/h：4 通过、4.0001 拒绝、0 拒绝", () => {
    expect(acceptsCondition({ ...FUNDING, hourlyRatePct: "4" })).toBe(true);
    expect(acceptsCondition({ ...FUNDING, hourlyRatePct: "4.0001" })).toBe(false);
    expect(acceptsCondition({ ...FUNDING, hourlyRatePct: "0" })).toBe(false);
    expect(acceptsCondition({ ...FUNDING, hourlyRatePct: "-0.01" })).toBe(false);
  });

  it("保证金率阈值 ∈ (0, 1]", () => {
    expect(acceptsCondition({ ...MARGIN, threshold: "1" })).toBe(true);
    expect(acceptsCondition({ ...MARGIN, threshold: "1.01" })).toBe(false);
    expect(acceptsCondition({ ...MARGIN, threshold: "0" })).toBe(false);
  });

  it("目标范围按 kind 封闭：仓位异动不收 held、强平距离不收 all", () => {
    expect(acceptsCondition({ ...POSITION, target: { scope: "held" } })).toBe(false);
    expect(acceptsCondition({ ...LIQ, target: { scope: "all" } })).toBe(false);
  });

  it("未知 kind、错误版本号、多余字段都拒", () => {
    expect(acceptsCondition({ ...PRICE, kind: "volume_spike" })).toBe(false);
    expect(acceptsCondition({ ...PRICE, v: 2 })).toBe(false);
    expect(acceptsCondition({ ...PRICE, note: "free text" })).toBe(false);
  });
});

describe("TriggerSchema · condition", () => {
  it("1~5 个条件：0 个与 6 个都拒", () => {
    expect(accepts(conditionTrigger([PRICE]))).toBe(true);
    expect(accepts(conditionTrigger([PRICE, LIQ, MARGIN, FUNDING, POSITION]))).toBe(true);
    expect(accepts(conditionTrigger([]))).toBe(false);
    expect(accepts(conditionTrigger([PRICE, LIQ, MARGIN, FUNDING, POSITION, PRICE]))).toBe(false);
  });

  it("间隔只开 5 / 15 / 30 / 60", () => {
    for (const minutes of [5, 15, 30, 60])
      expect(accepts(conditionTrigger([PRICE], minutes))).toBe(true);
    expect(accepts(conditionTrigger([PRICE], 10))).toBe(false);
    expect(accepts(conditionTrigger([PRICE], 1))).toBe(false);
  });

  it("条件不合法 ⇒ 整个触发器不合法", () => {
    expect(accepts(conditionTrigger([{ ...PRICE, price: "0" }]))).toBe(false);
  });
});

describe("TriggerSchema · calendar_upcoming（ADR-0297 §3）", () => {
  it("合法：引用连接 id、1~5 个日历、提前量 ≥ 检查间隔", () => {
    expect(accepts(conditionTrigger([CALENDAR], 15))).toBe(true);
    expect(accepts(conditionTrigger([CALENDAR, MARGIN], 5))).toBe(true);
  });

  it("提前量小于检查间隔 ⇒ 拒（保证不会因节拍漏掉）", () => {
    expect(accepts(conditionTrigger([CALENDAR], 30))).toBe(false);
    expect(accepts(conditionTrigger([{ ...CALENDAR, leadMin: 30 }], 30))).toBe(true);
  });

  it("提前量 ∈ [5, 1440] 的整数", () => {
    expect(acceptsCondition({ ...CALENDAR, leadMin: 1440 })).toBe(true);
    expect(acceptsCondition({ ...CALENDAR, leadMin: 1441 })).toBe(false);
    expect(acceptsCondition({ ...CALENDAR, leadMin: 4 })).toBe(false);
    expect(acceptsCondition({ ...CALENDAR, leadMin: 15.5 })).toBe(false);
  });

  it("日历 1~5 个、不重复、只收标识字符；连接 id 只收 UUID（不能引用内置 hl）", () => {
    expect(acceptsCondition({ ...CALENDAR, calendarIds: [] })).toBe(false);
    expect(acceptsCondition({ ...CALENDAR, calendarIds: ["a", "b", "c", "d", "e", "f"] })).toBe(
      false,
    );
    expect(acceptsCondition({ ...CALENDAR, calendarIds: ["primary", "primary"] })).toBe(false);
    expect(acceptsCondition({ ...CALENDAR, calendarIds: ["has space"] })).toBe(false);
    expect(acceptsCondition({ ...CALENDAR, connectionId: "hl" })).toBe(false);
  });

  it("不收自由文本（标题 / 关键词）：多余字段拒", () => {
    expect(acceptsCondition({ ...CALENDAR, titleContains: "FOMC" })).toBe(false);
  });

  it("对话提议的触发器只收 HL 条件", () => {
    expect(ProposalTriggerSchema.safeParse(conditionTrigger([PRICE])).success).toBe(true);
    expect(ProposalTriggerSchema.safeParse(conditionTrigger([CALENDAR], 15)).success).toBe(false);
  });
});

describe("TriggerSchema · webhook（ADR-0305 §1）", () => {
  it("v1 无参数；令牌等多余字段一律拒（令牌不进规范形）", () => {
    expect(accepts({ type: "webhook", v: 1 })).toBe(true);
    expect(accepts({ type: "webhook", v: 2 })).toBe(false);
    expect(accepts({ type: "webhook", v: 1, token: "abc" })).toBe(false);
  });

  it("对话提议收 webhook（ADR-0305 §10），同样不许带令牌", () => {
    expect(ProposalTriggerSchema.safeParse({ type: "webhook", v: 1 }).success).toBe(true);
    expect(ProposalTriggerSchema.safeParse({ type: "webhook", v: 1, url: "x" }).success).toBe(
      false,
    );
  });
});

describe("TriggerSchema · schedule", () => {
  it("cadence 只收 daily / weekdays / weekly", () => {
    expect(accepts(scheduleTrigger())).toBe(true);
    expect(accepts(scheduleTrigger({ cadence: "weekdays" }))).toBe(true);
    expect(accepts(scheduleTrigger({ cadence: "weekly", weekday: 7 }))).toBe(true);
    expect(accepts(scheduleTrigger({ cadence: "monthly" }))).toBe(false);
  });

  it("weekday 仅 weekly 必带，且 ∈ 1~7", () => {
    expect(accepts(scheduleTrigger({ cadence: "weekly" }))).toBe(false);
    expect(accepts(scheduleTrigger({ weekday: 3 }))).toBe(false);
    expect(accepts(scheduleTrigger({ cadence: "weekly", weekday: 0 }))).toBe(false);
    expect(accepts(scheduleTrigger({ cadence: "weekly", weekday: 8 }))).toBe(false);
  });

  it("time 必须是 24h HH:mm", () => {
    expect(accepts(scheduleTrigger({ time: "23:59" }))).toBe(true);
    expect(accepts(scheduleTrigger({ time: "24:00" }))).toBe(false);
    expect(accepts(scheduleTrigger({ time: "8:00" }))).toBe(false);
  });

  it("tz 必须是合法 IANA 名", () => {
    expect(accepts(scheduleTrigger({ tz: "America/New_York" }))).toBe(true);
    expect(accepts(scheduleTrigger({ tz: "UTC" }))).toBe(true);
    expect(accepts(scheduleTrigger({ tz: "Mars/Olympus_Mons" }))).toBe(false);
    expect(accepts(scheduleTrigger({ tz: "+01:00" }))).toBe(false);
    expect(accepts(scheduleTrigger({ tz: "" }))).toBe(false);
  });
});

describe("零依赖枚举表与 zod 对齐（mobile 表单读前者）", () => {
  it("CONDITION_KINDS = ConditionSchema 的判别值", () => {
    expect([...CONDITION_KINDS]).toEqual(ConditionKindSchema.options);
  });
});
