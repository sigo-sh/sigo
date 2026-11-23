import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { approvalIndexOf } from "./__fixtures__/approvalThread";
import {
  skillWriteBodyPreview,
  skillWriteCardsOf,
  skillWriteCardView,
  type SkillWriteCardCurrent,
} from "./skillWriteCardModel";

const DRAFT = {
  name: "funding-review",
  title: "Funding review",
  description: "Review funding.",
  body: "1. List positions.",
  references: [],
  requiredConnections: [],
};
const WEB = { kind: "web", ref: "research.example.com" } as const;
const GMAIL = { kind: "connector", connector: "gmail", ref: "alerts@x.com" } as const;

function message(parts: unknown[], metadata?: unknown, id = "m-1"): UIMessage {
  return {
    id,
    role: "assistant",
    parts,
    ...(metadata === undefined ? {} : { metadata }),
  } as UIMessage;
}

function awaiting(approvalId: string, intent: unknown, extra: Record<string, unknown> = {}) {
  return {
    type: "tool-save_skill",
    toolCallId: `call-${approvalId}`,
    state: "output-available",
    input: {},
    output: {
      status: "awaiting_approval",
      approvalId,
      kind: "persistent_change",
      intent,
      preview: null,
      reasonCodes: ["persistent_change", "tainted_context"],
      executionTargets: [],
      taintSources: [WEB],
      deadline: "2026-11-17T00:00:00.000Z",
      duplicate: false,
      message: "m",
      ...extra,
    },
  };
}

const create = { op: "create", origin: "user_requested", changeNote: "Saved it.", draft: DRAFT };
const update = {
  op: "update",
  origin: "bot_suggested",
  changeNote: "Tightened step one.",
  draft: DRAFT,
  skillId: "s1",
  baseVersion: 3,
};

function receipt(status: string, result: unknown = null) {
  return message(
    [],
    {
      approvalReceipts: [
        {
          approvalId: "a1",
          kind: "persistent_change",
          action: "save_skill",
          intent: create,
          status,
          result,
          resolvedAt: "2026-11-16T00:00:00.000Z",
        },
      ],
    },
    "m-2",
  );
}

describe("skillWriteCardsOf（SIGLA-2490）", () => {
  it("进卡的 save_skill → 一张待确认卡（新建 / 修改目标、草稿、changeNote、污染来源、截止）", () => {
    const m = message([awaiting("a1", create), awaiting("a2", update, { taintSources: [] })]);
    const cards = skillWriteCardsOf(m, approvalIndexOf([m]));
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatchObject({
      approvalId: "a1",
      target: { op: "create" },
      draft: DRAFT,
      changeNote: "Saved it.",
      origin: "user_requested",
      taintSources: [WEB],
      deadline: "2026-11-17T00:00:00.000Z",
      status: { kind: "pending" },
    });
    expect(cards[1]).toMatchObject({
      target: { op: "update", skillId: "s1", baseVersion: 3 },
      taintSources: [],
    });
  });

  it("状态取回执：拒 → declined；过期 → expired；执行成 → saved；skill_changed → failed", () => {
    const m = message([awaiting("a1", create)]);
    const status = (later: UIMessage) =>
      skillWriteCardsOf(m, approvalIndexOf([m, later]))[0]?.status;
    expect(status(receipt("denied"))).toEqual({ kind: "declined" });
    expect(status(receipt("expired"))).toEqual({ kind: "expired" });
    const change = {
      kind: "created",
      skillId: "s9",
      name: "funding-review",
      title: null,
      version: 1,
      parentVersion: null,
      changeNote: "Saved it.",
      fields: [],
    };
    expect(
      status(receipt("executed", { ok: true, change, undoneAt: null, message: "done" })),
    ).toEqual({ kind: "saved", change });
    expect(
      status(receipt("failed", { ok: false, error: "skill_changed", message: "m", skillId: null })),
    ).toEqual({ kind: "failed", error: "skill_changed" });
  });

  it("当场写的 / 判定前拒的 / 坏意图 / 同一张审批第二次出现 → 不出卡", () => {
    const m = message([
      {
        type: "tool-save_skill",
        toolCallId: "c-saved",
        state: "output-available",
        input: {},
        output: { status: "saved", approvalId: "a9", result: {}, message: "m" },
      },
      awaiting("a1", { op: "create" }),
      awaiting("a2", create),
      { ...awaiting("a2", create), toolCallId: "call-dup" },
    ]);
    expect(skillWriteCardsOf(m, approvalIndexOf([m])).map((card) => card.approvalId)).toEqual([
      "a2",
    ]);
  });
});

describe("skillWriteCardView（§5.1 / §7.6 / §8）", () => {
  const enabledTrusted: SkillWriteCardCurrent = {
    enabled: true,
    trust: "trusted",
    catalogDescription: null,
    taintSources: [],
  };

  it("污染写入改已启用的可信 skill、没有目录描述 → 写出不可信、将被停用、给输入框", () => {
    expect(
      skillWriteCardView({ target: update as never, taintSources: [WEB] }, enabledTrusted),
    ).toEqual({
      writtenTrust: "untrusted",
      willDisable: true,
      offersCatalogDescription: true,
      noTraining: false,
    });
  });

  it("已有目录描述 / 已停用 / 本就不可信 → 不会因此停用；干净写入改可信 skill → 仍可信", () => {
    const target = { op: "update", skillId: "s1", baseVersion: 3 } as const;
    expect(
      skillWriteCardView(
        { target, taintSources: [WEB] },
        { ...enabledTrusted, catalogDescription: "Mine." },
      ).willDisable,
    ).toBe(false);
    expect(
      skillWriteCardView({ target, taintSources: [WEB] }, { ...enabledTrusted, enabled: false })
        .willDisable,
    ).toBe(false);
    expect(
      skillWriteCardView(
        { target, taintSources: [] },
        { ...enabledTrusted, trust: "untrusted", taintSources: [GMAIL] },
      ),
    ).toEqual({
      writtenTrust: "untrusted",
      willDisable: false,
      offersCatalogDescription: false,
      noTraining: true,
    });
    expect(skillWriteCardView({ target, taintSources: [] }, enabledTrusted).writtenTrust).toBe(
      "trusted",
    );
  });

  it("新建：污染 → 不可信、给输入框（不补即停用）；读过 Gmail → 不可训练；干净 → 可信、不给", () => {
    const target = { op: "create" } as const;
    expect(skillWriteCardView({ target, taintSources: [WEB, GMAIL] }, null)).toEqual({
      writtenTrust: "untrusted",
      willDisable: false,
      offersCatalogDescription: true,
      noTraining: true,
    });
    expect(skillWriteCardView({ target, taintSources: [] }, null)).toEqual({
      writtenTrust: "trusted",
      willDisable: false,
      offersCatalogDescription: false,
      noTraining: false,
    });
  });
});

describe("skillWriteBodyPreview", () => {
  it("≤ 20 行原样；超过折叠成前 20 行并回被折叠行数", () => {
    expect(skillWriteBodyPreview("a\nb")).toEqual({ preview: "a\nb", hiddenLines: 0 });
    const body = Array.from({ length: 25 }, (_, i) => `line ${String(i + 1)}`).join("\n");
    const { preview, hiddenLines } = skillWriteBodyPreview(body);
    expect(preview.split("\n")).toHaveLength(20);
    expect(hiddenLines).toBe(5);
  });
});
