import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { approvalIndexOf } from "@sigla/agent-tooling";

import type { ProfileEntryView } from "../../domain/value-objects/proposalProtocol";
import {
  profileMemoryLeadsText,
  profileMemoryNotesOf,
  profileMemoryNoteView,
  profileMemorySnapshotOf,
  type ProfileMemorySnapshot,
} from "./profileMemoryModel";

function message(parts: unknown[], metadata?: unknown, id = "m-1"): UIMessage {
  return {
    id,
    role: "assistant",
    parts,
    ...(metadata === undefined ? {} : { metadata }),
  } as UIMessage;
}

const ADDED = { kind: "added", entryId: "e1", revision: 1, body: "Never above 5×" };
const REPLACED = {
  kind: "replaced",
  entryId: "e2",
  revision: 1,
  body: "Never above 3×",
  before: { entryId: "e1", body: "Never above 5×" },
};
const RETIRED = { kind: "retired", entryId: "e3", revision: 2, body: "Keep ETH out" };

function auto(approvalId: string, result: unknown, tool = "save_profile_entry", intent?: unknown) {
  const ok = typeof result === "object" && result !== null && (result as { ok?: unknown }).ok;
  return {
    type: `tool-${tool}`,
    toolCallId: `call-${approvalId}`,
    state: "output-available",
    input: {},
    output: { status: ok ? "saved" : "not_saved", approvalId, intent, result, message: "…" },
  };
}

const written = (change: unknown) => ({ ok: true, change, undoneAt: null, message: "done" });

function entry(entryId: string, revision: number): ProfileEntryView {
  return {
    entryId,
    body: "x",
    source: "bot_auto",
    sourceBotId: null,
    sourceBotName: null,
    sourceRunId: null,
    sourceMessageId: null,
    revision,
    createdAt: "",
    updatedAt: "",
  };
}

const ready = (entries: readonly ProfileEntryView[]): ProfileMemorySnapshot => ({
  status: "ready",
  entries,
});
const LOADING: ProfileMemorySnapshot = { status: "loading" };
const UNAVAILABLE: ProfileMemorySnapshot = { status: "unavailable" };

describe("profileMemoryNotesOf（SIGLA-2022）", () => {
  it("三种写成了的行：新增 / 替换（带旧正文）/ 退役；还是当时那一版 → live", () => {
    const m = message([
      auto("a1", written(ADDED)),
      auto("a2", written(REPLACED)),
      auto("a3", written(RETIRED), "retire_profile_entry"),
    ]);
    const notes = profileMemoryNotesOf(m, approvalIndexOf([m]), ready([entry("e2", 1)]));
    expect(
      notes.map((note) => [note.kind, note.body, "before" in note ? note.before : null]),
    ).toEqual([
      ["remembered", "Never above 5×", null],
      ["updated", "Never above 3×", "Never above 5×"],
      ["no_longer_remembered", "Keep ETH out", null],
    ]);
    // e1 已被 e2 替换（不在画像里）→ changed；e2 是当时那一版 → live；e3 退役后仍不在 → live
    expect(notes.map((note) => ("state" in note ? note.state : null))).toEqual([
      "changed",
      "live",
      "live",
    ]);
  });

  it("撤销后：回执里的结果带 undoneAt → undone（优先于画像现状，加载中也照常）；版本变了 → changed", () => {
    const m = message([auto("a1", written(ADDED))]);
    const receipt = {
      approvalId: "a1",
      kind: "persistent_change",
      action: "save_profile_entry",
      intent: {},
      status: "executed",
      result: { ...written(ADDED), undoneAt: "2026-11-07T00:00:00.000Z" },
      resolvedAt: "2026-11-07T00:00:00.000Z",
    };
    const later = message([], { approvalReceipts: [receipt] }, "m-2");
    for (const profile of [ready([]), LOADING, UNAVAILABLE])
      expect(profileMemoryNotesOf(m, approvalIndexOf([m, later]), profile)[0]).toMatchObject({
        state: "undone",
      });
    expect(profileMemoryNotesOf(m, approvalIndexOf([m]), ready([entry("e1", 2)]))[0]).toMatchObject(
      { state: "changed" },
    );
  });

  it("画像现状三态（SIGLA-2099）：加载中 → pending（不出 Undo 也不出 Changed since）；拉取失败 → live；已到 → live / changed", () => {
    const m = message([auto("a1", written(ADDED))]);
    const stateOf = (profile: ProfileMemorySnapshot) => {
      const note = profileMemoryNotesOf(m, approvalIndexOf([m]), profile)[0];
      return note !== undefined && "state" in note ? note.state : null;
    };
    expect(stateOf(LOADING)).toBe("pending");
    expect(stateOf(UNAVAILABLE)).toBe("live");
    expect(stateOf(ready([entry("e1", 1)]))).toBe("live");
    expect(stateOf(ready([entry("e1", 2)]))).toBe("changed");
    const pending = profileMemoryNotesOf(m, approvalIndexOf([m]), LOADING)[0];
    expect(pending && profileMemoryNoteView(pending)).toMatchObject({
      changed: false,
      undoable: false,
      body: "Never above 5×",
    });
  });

  it("没写成：写满 / 已被改过 → not_remembered + 原因，正文取意图；确认卡与别的 tool 不出行", () => {
    const m = message([
      auto("a1", { ok: false, error: "profile_full", message: "full" }, "save_profile_entry", {
        op: "add",
        body: "Only US hours",
        origin: "user_stated",
      }),
      auto("a2", { ok: false, error: "internal", message: "boom" }),
      {
        type: "tool-save_profile_entry",
        toolCallId: "c",
        state: "output-available",
        output: { status: "awaiting_approval", approvalId: "a3" },
      },
      { type: "tool-hl__get_markets", toolCallId: "d", state: "output-available", output: {} },
    ]);
    expect(profileMemoryNotesOf(m, approvalIndexOf([m]), LOADING)).toEqual([
      expect.objectContaining({
        kind: "not_remembered",
        body: "Only US hours",
        rejection: "profile_full",
      }),
      expect.objectContaining({ kind: "not_remembered", body: "", rejection: "internal" }),
    ]);
  });
});

describe("profileMemorySnapshotOf（SIGLA-2099）", () => {
  it("有数据 → ready（重拉失败也按手里那份）；没数据且失败 → unavailable；其余 → loading", () => {
    const data = { entries: [entry("e1", 1)] };
    expect(profileMemorySnapshotOf({ data, isError: false })).toEqual(ready(data.entries));
    expect(profileMemorySnapshotOf({ data, isError: true })).toEqual(ready(data.entries));
    expect(profileMemorySnapshotOf({ data: undefined, isError: true })).toEqual(UNAVAILABLE);
    expect(profileMemorySnapshotOf({ data: undefined, isError: false })).toEqual(LOADING);
  });
});

describe("profileMemoryLeadsText（SIGLA-2023）", () => {
  const text = (value: string) => ({ type: "text", text: value });
  const tool = auto("a1", written(ADDED));

  it("画像 tool 在第一段文字之前 → 记忆行排在正文前；之后 / 没有画像 tool → 排在正文后", () => {
    expect(profileMemoryLeadsText(message([tool, text("The article says…")]))).toBe(true);
    expect(profileMemoryLeadsText(message([text(""), tool, text("…")]))).toBe(true);
    expect(profileMemoryLeadsText(message([text("Got it."), tool]))).toBe(false);
    expect(profileMemoryLeadsText(message([text("Hi")]))).toBe(false);
  });
});

describe("profileMemoryNoteView（SIGLA-2024，两壳记忆行共用的派生）", () => {
  const written = {
    approvalId: "a1",
    toolCallId: "c1",
    tool: "save_profile_entry",
    entryId: "e1",
  } as const;

  it("新增 / 替换 / 退役：划线与正文、可否撤销", () => {
    expect(
      profileMemoryNoteView({
        ...written,
        kind: "remembered",
        body: "B",
        before: null,
        state: "live",
      }),
    ).toEqual({ struck: null, body: "B", changed: false, full: false, undoable: true });
    expect(
      profileMemoryNoteView({ ...written, kind: "updated", body: "B", before: "A", state: "live" }),
    ).toEqual({ struck: "A", body: "B", changed: false, full: false, undoable: true });
    expect(
      profileMemoryNoteView({
        ...written,
        kind: "no_longer_remembered",
        body: "A",
        before: null,
        state: "changed",
      }),
    ).toEqual({ struck: "A", body: null, changed: true, full: false, undoable: false });
  });

  it("没写成：写满 / 已被改过；空正文不显示", () => {
    const base = { approvalId: "a2", toolCallId: "c2", tool: "save_profile_entry" } as const;
    expect(
      profileMemoryNoteView({
        ...base,
        kind: "not_remembered",
        body: "B",
        rejection: "profile_full",
      }),
    ).toEqual({ struck: null, body: "B", changed: false, full: true, undoable: false });
    expect(
      profileMemoryNoteView({
        ...base,
        kind: "not_remembered",
        body: "",
        rejection: "entry_changed",
      }),
    ).toEqual({ struck: null, body: null, changed: true, full: false, undoable: false });
  });
});
