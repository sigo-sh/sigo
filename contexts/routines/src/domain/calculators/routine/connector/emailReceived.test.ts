import { describe, expect, it } from "vitest";

import {
  ConditionSchema,
  type EmailReceivedCondition,
} from "../../../value-objects/routine/condition";
import type {
  EmailMessageReading,
  MailboxReading,
} from "../../../value-objects/routine/connectorFacts";
import { RunHitSchema } from "../../../value-objects/routine/runHit";
import { evaluate, type CheckReading, type ConditionRuntimeState } from "../conditionEvaluator";
import {
  dkimAligned,
  emailPasses,
  historyAfter,
  senderAllowed,
  withoutSenders,
} from "./emailReceived";

const CONNECTION = "11111111-2222-4333-8444-555555555555";
const NOW = "2026-11-15T10:00:00.000Z";

const CONDITION: EmailReceivedCondition = {
  kind: "email_received",
  v: 1,
  connectionId: CONNECTION,
  senders: ["binance.com", "desk@broker.example"],
  requireDkimAligned: true,
  inboxOnly: true,
};

function message(overrides: Partial<EmailMessageReading> = {}): EmailMessageReading {
  return {
    messageId: "19d0000000000001",
    threadId: "19d0000000000001",
    historyId: "101",
    date: "2026-11-15T09:58:00.000Z",
    from: "alerts@binance.com",
    labels: ["INBOX", "UNREAD"],
    dkim: "pass",
    spf: "pass",
    dkimPassDomains: ["binance.com"],
    ...overrides,
  };
}

function reading(mailbox: Partial<MailboxReading> = {}): CheckReading {
  return {
    checkedAt: NOW,
    intervalMin: 5,
    mailboxes: new Map([
      [CONNECTION, { dataTime: NOW, from: "100", through: "110", messages: [], ...mailbox }],
    ]),
  };
}

function armed(historyId: string): ConditionRuntimeState {
  return {
    armed: true,
    baselinePending: false,
    snapshot: { v: 1, checkedAt: "2026-11-15T09:55:00.000Z", historyId },
  };
}
const BASELINE: ConditionRuntimeState = { armed: true, baselinePending: true, snapshot: null };

describe("historyAfter", () => {
  it.each([
    ["10", "9", true],
    ["9", "10", false],
    ["100", "100", false],
    ["18446744073709551615", "18446744073709551614", true],
    ["0012", "11", true],
  ])("%s after %s → %s", (a, b, expected) => {
    expect(historyAfter(a, b)).toBe(expected);
  });
});

describe("发件人白名单（ADR-0297 §4）", () => {
  it.each([
    ["alerts@binance.com", true, "域名项命中"],
    ["noreply@mail.binance.com", true, "域名项含子域"],
    ["alerts@binance.com.evil.example", false, "后缀伪装不算"],
    ["alerts@notbinance.com", false, "同尾不同域不算"],
    ["desk@broker.example", true, "完整邮箱逐字相等"],
    ["other@broker.example", false, "完整邮箱项不含同域别的地址"],
    [null, false, "没有可用发件地址"],
  ] as const)("%s → %s（%s）", (from, expected, _why) => {
    expect(senderAllowed(from, CONDITION.senders)).toBe(expected);
  });
});

describe("DKIM 对齐", () => {
  it.each([
    [["binance.com"], "alerts@binance.com", true, "同域"],
    [["binance.com"], "alerts@mail.binance.com", true, "发件域是签名域的子域"],
    [["mail.binance.com"], "alerts@binance.com", true, "签名域是发件域的子域"],
    [["amazonses.com"], "alerts@binance.com", false, "第三方代签不对齐"],
    [[], "alerts@binance.com", false, "没有通过的签名"],
    [["evil-binance.com"], "alerts@binance.com", false, "相似域不对齐"],
  ])("%j / %s → %s（%s）", (domains, from, expected) => {
    expect(dkimAligned({ from, dkimPassDomains: domains })).toBe(expected);
  });
});

describe("判定表：一封邮件符不符合条件", () => {
  it.each([
    [message(), CONDITION, true, "白名单 + DKIM 对齐 + 收件箱"],
    [message({ from: "x@evil.example" }), CONDITION, false, "不在白名单"],
    [message({ dkimPassDomains: [] }), CONDITION, false, "DKIM 没过"],
    [message({ dkimPassDomains: ["sendgrid.net"] }), CONDITION, false, "DKIM 过但不对齐"],
    [
      message({ dkimPassDomains: [] }),
      { ...CONDITION, requireDkimAligned: false },
      true,
      "关掉 DKIM 要求后不看签名",
    ],
    [message({ labels: ["SPAM"] }), CONDITION, false, "垃圾邮件"],
    [
      message({ labels: ["SPAM"] }),
      { ...CONDITION, inboxOnly: false },
      false,
      "关收件箱也不算垃圾邮件",
    ],
    [message({ labels: ["TRASH"] }), { ...CONDITION, inboxOnly: false }, false, "回收站"],
    [message({ labels: ["UNREAD"] }), CONDITION, false, "已归档（不在收件箱）"],
    [
      message({ labels: ["UNREAD"] }),
      { ...CONDITION, inboxOnly: false },
      true,
      "关收件箱后已归档也算",
    ],
    [message({ labels: ["SENT", "INBOX"] }), CONDITION, false, "自己发出的"],
  ])("%#：%s", (item, condition, expected) => {
    expect(emailPasses(condition, item)).toBe(expected);
  });
});

describe("evaluateEmailReceived", () => {
  it("首检只定基线：游标定到读到哪里、不命中", () => {
    const result = evaluate(
      CONDITION,
      BASELINE,
      reading({ from: null, through: "120", messages: [] }),
    );
    expect(result.hit).toBe(false);
    expect(result.nextState).toMatchObject({
      baselinePending: false,
      snapshot: { historyId: "120" },
    });
  });

  it("基线待定时即使读到增量也不命中（恢复后首检只定基线）", () => {
    const result = evaluate(
      CONDITION,
      { ...armed("100"), baselinePending: true },
      reading({ messages: [message()] }),
    );
    expect(result.hit).toBe(false);
    expect(result.nextState.snapshot?.historyId).toBe("110");
  });

  it("增量里符合的新邮件 → 命中，游标前移；只认自己游标之后的记录", () => {
    const result = evaluate(
      CONDITION,
      armed("102"),
      reading({
        messages: [
          message({ messageId: "a1", historyId: "101" }),
          message({ messageId: "a2", historyId: "105" }),
        ],
      }),
    );
    expect(result).toMatchObject({ hit: true, observed: "1", threshold: "1", coin: null });
    expect(result.emails?.map((email) => email.messageId)).toEqual(["a2"]);
    expect(result.nextState.snapshot?.historyId).toBe("110");
  });

  it("一拍多封合成一次命中：observed = 总数，载荷最多 20 封（最新的，按时间升序）", () => {
    const messages = Array.from({ length: 25 }, (_, index) =>
      message({
        messageId: `m${String(index).padStart(2, "0")}`,
        historyId: String(101 + index),
        date: new Date(Date.parse("2026-11-15T09:00:00.000Z") + index * 60_000).toISOString(),
      }),
    );
    const result = evaluate(CONDITION, armed("100"), reading({ through: "200", messages }));
    expect(result.observed).toBe("25");
    expect(result.emails).toHaveLength(20);
    expect(result.emails?.[0]?.messageId).toBe("m05");
    expect(result.emails?.at(-1)?.messageId).toBe("m24");
  });

  it("命中快照只有 (a)(b)：没有主题 / 正文；可过 RunHit schema", () => {
    const result = evaluate(CONDITION, armed("100"), reading({ messages: [message()] }));
    const [email] = result.emails ?? [];
    expect(Object.keys(email ?? {}).sort()).toEqual(
      ["date", "dkim", "dkimAligned", "from", "labels", "messageId", "spf", "threadId"].sort(),
    );
    const hit = {
      conditionIndex: 0,
      kind: "email_received",
      coin: null,
      observed: result.observed,
      threshold: result.threshold,
      checkedAt: NOW,
      dataTime: result.dataTime,
      emails: result.emails,
    };
    expect(RunHitSchema.safeParse(hit).success).toBe(true);
  });

  it("不训练的模型以外只带 (a)：发件地址剥掉", () => {
    const result = evaluate(CONDITION, armed("100"), reading({ messages: [message()] }));
    const stripped = withoutSenders(result.emails ?? []);
    expect(stripped[0]).not.toHaveProperty("from");
    expect(stripped[0]).toMatchObject({ messageId: "19d0000000000001", dkimAligned: true });
  });

  it("读的起点晚于自己的游标（游标已失效 / 不覆盖）→ 重定基线、不命中", () => {
    const expired = evaluate(
      CONDITION,
      armed("100"),
      reading({ from: null, through: "300", messages: [] }),
    );
    expect(expired.hit).toBe(false);
    expect(expired.nextState.snapshot?.historyId).toBe("300");
    const later = evaluate(
      CONDITION,
      armed("100"),
      reading({ from: "150", through: "300", messages: [message({ historyId: "160" })] }),
    );
    expect(later.hit).toBe(false);
    expect(later.nextState.snapshot?.historyId).toBe("300");
  });

  it("单拍预算截断：读到的终点在自己游标之前时游标不倒退", () => {
    const result = evaluate(
      CONDITION,
      armed("150"),
      reading({ from: "100", through: "120", messages: [message({ historyId: "110" })] }),
    );
    expect(result.hit).toBe(false);
    expect(result.nextState.snapshot?.historyId).toBe("150");
  });

  it("同一封邮件在增量里出现两次只算一次", () => {
    const result = evaluate(
      CONDITION,
      armed("100"),
      reading({ messages: [message({ historyId: "101" }), message({ historyId: "102" })] }),
    );
    expect(result.observed).toBe("1");
  });

  it("本拍没读这个连接：不命中、状态不动", () => {
    const state = armed("100");
    const result = evaluate(CONDITION, state, { checkedAt: NOW, intervalMin: 5 });
    expect(result.hit).toBe(false);
    expect(result.nextState).toBe(state);
  });
});

describe("EmailReceivedConditionSchema", () => {
  it("白名单必填 1~20 项、不重复、只收小写邮箱或域名", () => {
    expect(ConditionSchema.safeParse(CONDITION).success).toBe(true);
    expect(ConditionSchema.safeParse({ ...CONDITION, senders: [] }).success).toBe(false);
    expect(
      ConditionSchema.safeParse({
        ...CONDITION,
        senders: Array.from({ length: 21 }, (_, index) => `s${String(index)}.example`),
      }).success,
    ).toBe(false);
    expect(
      ConditionSchema.safeParse({ ...CONDITION, senders: ["binance.com", "binance.com"] }).success,
    ).toBe(false);
    for (const bad of ["*", "Binance.com", "binance", "a b@c.com", "@binance.com"]) {
      expect(ConditionSchema.safeParse({ ...CONDITION, senders: [bad] }).success).toBe(false);
    }
  });

  it("不收主题 / 关键词（strictObject）", () => {
    expect(ConditionSchema.safeParse({ ...CONDITION, subject: "FOMC" }).success).toBe(false);
  });
});
