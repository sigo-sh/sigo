// Telegram 审批（SIGLA-2471，ADR-0306 §7）：能力分档、callback 引用、窗口、卡片摘要与结论。
import { describe, expect, it } from "vitest";

import { settleOnOf } from "@sigla/approval-protocol";
import { externalWriteApprovalKindSpec } from "@sigla/connectors/server";
import {
  START_LIVE_DEPLOYMENT_ACTION,
  venueWriteApprovalKindSpec,
} from "@sigla/trade-execution/server";

import type { Approval } from "../entities/approval";
import { persistentChangeApprovalKindSpec } from "../entities/approvalKindSpecs";
import {
  parseTelegramApprovalCallback,
  TELEGRAM_APPROVAL_WINDOW_MS,
  telegramApprovalCallbackData,
  telegramApprovalCard,
  telegramApprovalClosesAt,
  telegramApprovalConclusion,
  telegramApprovalOpen,
  telegramApprovalTier,
  type ApprovalSurfacesOf,
} from "./telegramApproval";

/** 同组合根的结算端规则：各 context 的种类声明 + 执行环境的开实盘只认手机。 */
const SPECS = {
  persistent_change: persistentChangeApprovalKindSpec(),
  external_write: externalWriteApprovalKindSpec(),
  venue_write: venueWriteApprovalKindSpec(),
} as const;
const SURFACES: ApprovalSurfacesOf = (kind, action) => {
  if (action === START_LIVE_DEPLOYMENT_ACTION) return ["mobile"];
  const spec = (SPECS as Record<string, (typeof SPECS)[keyof typeof SPECS]>)[kind];
  return spec === undefined ? null : settleOnOf(spec, action);
};

const ID = "3f2a8c1e-5b7d-4e9a-8c6f-1a2b3c4d5e6f";
const LINK = "https://testnet.sigla.pro/bot/b-1?m=m-1";
const CREATED = Date.parse("2026-11-17T08:00:00.000Z");

function approval(overrides: Partial<Approval>): Approval {
  return {
    id: ID,
    botId: "b-1",
    sourceDeploymentId: null,
    kind: "external_write",
    action: "gmail__send_draft",
    intentHash: "h",
    intent: {},
    preview: null,
    sourceRunId: "r-1",
    sourceToolCallId: "c-1",
    reasonCodes: [],
    taintSources: [],
    skillsInContext: [],
    deadline: CREATED + 24 * 60 * 60 * 1000,
    status: "pending",
    result: null,
    decidedBy: null,
    receiptAfterMessageId: null,
    createdAt: new Date(CREATED).toISOString(),
    updatedAt: new Date(CREATED).toISOString(),
    resolvedAt: null,
    ...overrides,
  };
}

const GMAIL_SEND = {
  kind: "gmail.send",
  connection: { title: "Gmail", alias: "Work", externalAccount: "me@desk.example" },
  send: true,
  from: "me@desk.example",
  draft: {
    to: ["desk@broker.example"],
    cc: [],
    bcc: [],
    subject: "Hedge",
    body: "Please hedge 2 ETH.",
    attachments: [],
  },
  contentHash: "x",
  editableFields: [],
};

describe("telegramApprovalTier（ADR-0306 §7 能力分档）", () => {
  it.each([
    ["external_write", "gmail__send_draft", null, "inline"],
    ["external_write", "telegram__send_message", null, "inline"],
    ["external_write", "google_calendar__create_event", null, "inline"],
    ["computer_effect", "computer__publish", null, "inline"],
    ["persistent_change", "propose_routine", null, "back_to_app"],
    ["persistent_change", "save_profile_entry", null, "back_to_app"],
    ["persistent_change", "save_skill", null, "back_to_app"],
    ["persistent_change", "propose_connection_grant", null, "back_to_app"],
    ["persistent_change", "start_paper_deployment", null, "back_to_app"],
    ["persistent_change", "start_live_deployment", null, "to_phone"],
    ["venue_write", "hl__place_order", null, "to_phone"],
    ["venue_write", "hl__cancel_order", null, "to_phone"],
  ] as const)("%s / %s → %s", (kind, action, preview, tier) => {
    expect(telegramApprovalTier({ kind, action, preview }, SURFACES)).toBe(tier);
  });

  it("自加 MCP 疑似动钱（moneyLocked）→ 回 App，不出按钮", () => {
    expect(
      telegramApprovalTier(
        {
          kind: "external_write",
          action: "mcp_pay__transfer",
          preview: { kind: "mcp.write", moneyLocked: true },
        },
        SURFACES,
      ),
    ).toBe("back_to_app");
  });

  it("反证：资金写与持久变更永远不出批准按钮", () => {
    for (const kind of ["venue_write", "persistent_change"] as const) {
      for (const action of ["hl__place_order", "propose_routine", "start_live_deployment", "x"]) {
        const tier = telegramApprovalTier({ kind, action, preview: null }, SURFACES);
        expect(tier).not.toBe("inline");
        const card = telegramApprovalCard(approval({ kind, action }), { tier, appLink: LINK });
        expect(card.buttons).toEqual([]);
      }
    }
  });
});

describe("callback_data 只放审批引用", () => {
  it("批准 / 拒绝两个引用 ≤ 64 字节，往返解析", () => {
    for (const approved of [true, false]) {
      const data = telegramApprovalCallbackData(ID, approved);
      expect(new TextEncoder().encode(data).length).toBeLessThanOrEqual(64);
      expect(data).not.toContain("gmail");
      expect(parseTelegramApprovalCallback(data)).toEqual({ approvalId: ID, approved });
    }
  });

  it("别的回调（绑定回执的 Disconnect）与畸形数据 → null", () => {
    expect(parseTelegramApprovalCallback("stop:owner-1")).toBeNull();
    expect(parseTelegramApprovalCallback("apv:x:abc")).toBeNull();
    expect(parseTelegramApprovalCallback("apv:y:")).toBeNull();
    expect(parseTelegramApprovalCallback(`apv:y:${ID} `)).toBeNull();
  });
});

describe("telegramApprovalClosesAt / telegramApprovalOpen（Telegram 按钮 5 分钟，起点 = 出卡时刻，review S2）", () => {
  const SENT = CREATED + 7 * 60 * 1000;

  it("按钮在出卡后 5 分钟失效（不是建审批后 5 分钟）：Run 跑了 7 分钟才出的卡照样有 5 分钟", () => {
    const pending = approval({});
    expect(telegramApprovalClosesAt(pending, SENT)).toBe(SENT + TELEGRAM_APPROVAL_WINDOW_MS);
    expect(telegramApprovalOpen(pending, SENT, SENT + 1)).toBe(true);
    expect(telegramApprovalOpen(pending, SENT, SENT + TELEGRAM_APPROVAL_WINDOW_MS - 1)).toBe(true);
    expect(telegramApprovalOpen(pending, SENT, SENT + TELEGRAM_APPROVAL_WINDOW_MS)).toBe(false);
  });

  it("审批自身的 deadline 更早 → 取较早者；已结算 → 不可批", () => {
    const short = approval({ deadline: SENT + 1000 });
    expect(telegramApprovalClosesAt(short, SENT)).toBe(SENT + 1000);
    expect(telegramApprovalOpen(short, SENT, SENT + 1000)).toBe(false);
    expect(telegramApprovalOpen(approval({ status: "denied" }), SENT, SENT + 1)).toBe(false);
  });
});

describe("telegramApprovalCard", () => {
  it("inline：摘要来自意图快照（发件账号、收件人、主题），发出警示，批准 / 拒绝两个按钮", () => {
    const card = telegramApprovalCard(
      approval({ preview: GMAIL_SEND, reasonCodes: ["external_send"] }),
      { tier: "inline", appLink: LINK },
    );
    expect(card.text.text).toContain("Send an email from me@desk.example");
    expect(card.text.text).toContain("To: desk@broker.example");
    expect(card.text.text).toContain("Subject: Hedge");
    expect(card.text.text).toContain("goes to other people and can't be taken back");
    expect(card.buttons).toEqual([
      { text: "Approve", callbackData: `apv:y:${ID}` },
      { text: "Decline", callbackData: `apv:n:${ID}` },
    ]);
  });

  it("污染轮的发出卡：列出读过的第三方来源（Telegram 转发）与新收件人警示", () => {
    const card = telegramApprovalCard(
      approval({
        preview: {
          ...GMAIL_SEND,
          warnings: { newRecipients: ["x@evil.example"], unverifiedLinks: [] },
        },
        taintSources: [{ kind: "channel", ref: "4711" }],
      }),
      { tier: "inline", appLink: LINK },
    );
    expect(card.text.text).toContain(
      "This run read third-party content: Telegram forwarded content",
    );
    expect(card.text.text).toContain("New recipients: x@evil.example");
    expect(card.buttons).toHaveLength(2);
  });

  it("第三方文本里的 URL 不可点（包 code）", () => {
    const card = telegramApprovalCard(
      approval({
        preview: {
          ...GMAIL_SEND,
          draft: { ...GMAIL_SEND.draft, subject: "go evil.example/login" },
        },
      }),
      { tier: "inline", appLink: LINK },
    );
    const start = card.text.text.indexOf("evil.example/login");
    expect(card.text.entities).toContainEqual({
      type: "code",
      offset: start,
      length: "evil.example/login".length,
    });
  });

  it("back_to_app：摘要 +「在 App 中处理」深链，无按钮", () => {
    const card = telegramApprovalCard(
      approval({
        kind: "persistent_change",
        action: "propose_routine",
        intent: { name: "Daily BTC" },
      }),
      { tier: "back_to_app", appLink: LINK },
    );
    expect(card.text.text).toContain("Create a routine\nName: Daily BTC");
    expect(card.text.text).toContain("Handle this in Sigla");
    expect(card.text.entities).toContainEqual(
      expect.objectContaining({ type: "text_link", url: LINK }),
    );
    expect(card.buttons).toEqual([]);
  });

  it("to_phone：「已发送到你的手机」，无按钮", () => {
    const card = telegramApprovalCard(
      approval({ kind: "venue_write", action: "hl__place_order" }),
      {
        tier: "to_phone",
        appLink: LINK,
      },
    );
    expect(card.text.text).toContain("Sent to your phone");
    expect(card.buttons).toEqual([]);
  });
});

describe("telegramApprovalConclusion：结算后的消息（撤按钮）", () => {
  it.each([
    [{ status: "executed", decidedBy: "telegram" }, "Approved on Telegram. Done."],
    [{ status: "executed", decidedBy: "mobile" }, "Approved in the Sigla app. Done."],
    [
      { status: "failed", decidedBy: "web" },
      "Approved in the Sigla app, but it didn't go through.",
    ],
    [{ status: "denied", decidedBy: "telegram" }, "Declined on Telegram. Nothing was done."],
    [{ status: "expired", decidedBy: null }, "Expired. Nothing was done."],
  ] as const)("%o → %s", (overrides, line) => {
    const text = telegramApprovalConclusion(approval({ preview: GMAIL_SEND, ...overrides }), {
      appLink: LINK,
    });
    expect(text.text).toContain("Send an email from me@desk.example");
    expect(text.text).toContain(line);
  });

  it("Telegram 这边过了 5 分钟、App 里仍待定 → 改成回 App", () => {
    const text = telegramApprovalConclusion(approval({ preview: GMAIL_SEND }), { appLink: LINK });
    expect(text.text).toContain("Too late to approve here");
    expect(text.entities).toContainEqual(expect.objectContaining({ type: "text_link", url: LINK }));
  });
});
