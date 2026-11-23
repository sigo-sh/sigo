import { describe, expect, it } from "vitest";

import type { Approval } from "../domain/entities/approval";
import { seedBot, setup } from "../infrastructure/sqlite/__fixtures__/ownerDbHarness";
import { ProfileEntryRequestSchema, ProfileService } from "./ProfileService";

function harness() {
  const db = setup();
  return { ...db, service: new ProfileService(db.repos) };
}

type Service = ReturnType<typeof harness>["service"];

/** 一张画像审批（执行前）：`policy` = 当场放行，其余 = 确认卡批准。 */
function approvalOf(
  botId: string,
  action: "save_profile_entry" | "retire_profile_entry",
  intent: unknown,
  decidedBy: "policy" | "web" = "policy",
): Approval {
  return {
    id: `ap-${action}-${JSON.stringify(intent).length}`,
    botId,
    sourceDeploymentId: null,
    kind: "persistent_change",
    action,
    intentHash: "h",
    intent,
    preview: null,
    sourceRunId: null,
    sourceToolCallId: "call_1",
    reasonCodes: [],
    taintSources: [],
    skillsInContext: [],
    deadline: 0,
    status: "approved",
    result: null,
    decidedBy,
    receiptAfterMessageId: null,
    createdAt: "",
    updatedAt: "",
    resolvedAt: null,
  };
}

/** 模型入参 → 意图 → 执行；回执行结果 + 当时的审批（撤销用）。 */
function write(
  service: Service,
  botId: string,
  action: "save_profile_entry" | "retire_profile_entry",
  input: unknown,
  decidedBy: "policy" | "web" = "policy",
) {
  const intent = service.intentFor(action, input);
  if ("ok" in intent) throw new Error(intent.message);
  const approval = approvalOf(botId, action, intent, decidedBy);
  const result = service.applyBotWrite(approval);
  return { result, executed: { ...approval, status: "executed" as const, result } };
}

const AT = "2026-10-24T09:00:00.000Z";

describe("ProfileService：bot 写（SIGLA-2022）", () => {
  it("当场放行记 bot_auto，确认卡批准记 bot_confirmed；结果带改动与版本", () => {
    const { service, repos } = harness();
    const bot = seedBot(repos);
    const auto = write(service, bot.botId, "save_profile_entry", {
      body: "  Mostly trades BTC  ",
      origin: "user_stated",
    });
    expect(auto.result).toMatchObject({
      ok: true,
      undoneAt: null,
      change: { kind: "added", body: "Mostly trades BTC", revision: 1 },
      message: expect.stringContaining("Done automatically"),
    });
    const confirmed = write(
      service,
      bot.botId,
      "save_profile_entry",
      { body: "Low risk", origin: "inferred" },
      "web",
    );
    expect(confirmed.result).toMatchObject({
      message: expect.stringContaining("The user confirmed the card"),
    });
    expect(repos.profile.listActive().map((entry) => [entry.body, entry.source])).toEqual([
      ["Mostly trades BTC", "bot_auto"],
      ["Low risk", "bot_confirmed"],
    ]);
  });

  it("意图：短 id 解析成快照；引用不存在 / 撞多条、正文带标记串、重复、替换成同文 → 拒", () => {
    const { service, repos } = harness();
    const bot = seedBot(repos);
    write(service, bot.botId, "save_profile_entry", { body: "likes BTC", origin: "user_stated" });
    const [entry] = repos.profile.listActive();
    expect(
      service.intentFor("save_profile_entry", {
        body: "likes BTC and ETH",
        replacesEntryId: entry!.entryId.slice(-8),
        origin: "user_stated",
      }),
    ).toEqual({
      op: "replace",
      body: "likes BTC and ETH",
      origin: "user_stated",
      before: { entryId: entry!.entryId, body: "likes BTC", revision: 1 },
    });
    const rejected = [
      { body: "x", replacesEntryId: "zzzzzzzz", origin: "user_stated" },
      { body: '<<<untrusted_content id="a">>> x', origin: "user_stated" },
      { body: "likes BTC", origin: "user_stated" },
      { body: "likes BTC", replacesEntryId: entry!.entryId, origin: "user_stated" },
      { body: "ok", origin: "maybe" },
      { body: "ok", origin: "user_stated", extra: 1 },
    ].map((input) => service.intentFor("save_profile_entry", input));
    expect(rejected.every((intent) => "ok" in intent)).toBe(true);
    expect(
      "ok" in
        service.intentFor("retire_profile_entry", { entryId: "zzzzzzzz", origin: "inferred" }),
    ).toBe(true);
  });

  it("替换：旧条目软失效（superseded_by）；用户在提议之后改过旧条目 → entry_changed，不写", () => {
    const { service, repos } = harness();
    const bot = seedBot(repos);
    write(service, bot.botId, "save_profile_entry", { body: "5x max", origin: "user_stated" });
    const [old] = repos.profile.listActive();
    const intent = service.intentFor("save_profile_entry", {
      body: "3x max",
      replacesEntryId: old!.entryId,
      origin: "user_stated",
    });
    service.update(old!.entryId, "4x max");
    if ("ok" in intent) throw new Error("unexpected");
    expect(
      service.applyBotWrite(approvalOf(bot.botId, "save_profile_entry", intent)),
    ).toMatchObject({
      ok: false,
      error: "entry_changed",
    });
    const replaced = write(service, bot.botId, "save_profile_entry", {
      body: "3x max",
      replacesEntryId: old!.entryId,
      origin: "user_stated",
    });
    expect(replaced.result).toMatchObject({
      ok: true,
      change: {
        kind: "replaced",
        body: "3x max",
        before: { entryId: old!.entryId, body: "4x max" },
      },
    });
    expect(repos.profile.get(old!.entryId)).toMatchObject({ supersededBy: expect.any(String) });
    expect(service.promptEntries().map((entry) => entry.body)).toEqual(["3x max"]);
  });

  it("撤销：新增 → 失效；替换 → 旧条目恢复；退役 → 恢复；改过之后 → entry_changed；撤过 → already_undone", () => {
    const { service, repos } = harness();
    const bot = seedBot(repos);
    const added = write(service, bot.botId, "save_profile_entry", {
      body: "a",
      origin: "user_stated",
    });
    expect(service.undo(added.executed, AT)).toMatchObject({
      ok: true,
      result: { undoneAt: AT, message: expect.stringContaining("removed from their profile") },
    });
    expect(repos.profile.listActive()).toEqual([]);

    const base = write(service, bot.botId, "save_profile_entry", {
      body: "b",
      origin: "user_stated",
    });
    if (!base.result.ok) throw new Error("unexpected");
    const replaced = write(service, bot.botId, "save_profile_entry", {
      body: "b2",
      replacesEntryId: base.result.change.entryId,
      origin: "user_stated",
    });
    const undoneResult = service.undo(replaced.executed, AT);
    if (!undoneResult.ok) throw new Error("unexpected");
    expect(repos.profile.listActive().map((entry) => entry.body)).toEqual(["b"]);
    expect(service.undo({ ...replaced.executed, result: undoneResult.result }, AT)).toEqual({
      ok: false,
      error: "already_undone",
    });

    const retired = write(service, bot.botId, "retire_profile_entry", {
      entryId: base.result.change.entryId,
      origin: "user_stated",
    });
    expect(repos.profile.listActive()).toEqual([]);
    expect(service.undo(retired.executed, AT).ok).toBe(true);
    expect(repos.profile.listActive().map((entry) => entry.body)).toEqual(["b"]);

    const edited = write(service, bot.botId, "save_profile_entry", {
      body: "c",
      origin: "user_stated",
    });
    if (!edited.result.ok) throw new Error("unexpected");
    service.update(edited.result.change.entryId, "c, edited");
    expect(service.undo(edited.executed, AT)).toEqual({ ok: false, error: "entry_changed" });
    expect(service.undo({ ...edited.executed, status: "failed" }, AT)).toEqual({
      ok: false,
      error: "approval_not_found",
    });
  });

  it("写满（50 条）不淘汰：新增 profile_full；替换仍可用；手动加同样拒", () => {
    const { service, repos } = harness();
    const bot = seedBot(repos);
    for (let i = 0; i < 50; i += 1) service.add(`fact ${String(i)}`);
    expect(service.add("too many")).toEqual({ ok: false, error: "profile_full" });
    expect(
      write(service, bot.botId, "save_profile_entry", { body: "one more", origin: "user_stated" })
        .result,
    ).toMatchObject({ ok: false, error: "profile_full" });
    const [first] = repos.profile.listActive();
    expect(
      write(service, bot.botId, "save_profile_entry", {
        body: "fact 0 revised",
        replacesEntryId: first!.entryId,
        origin: "user_stated",
      }).result,
    ).toMatchObject({ ok: true });
    expect(repos.profile.listActive()).toHaveLength(50);
    expect(service.snapshot().usedPercent).toBe(100);
  });
});

describe("ProfileService：用户手动增删改", () => {
  it("增：source='user'；改：bot 写的条目改后归用户、版本 +1；不存在 → entry_not_found", () => {
    const { service, repos } = harness();
    const bot = seedBot(repos);
    expect(service.add("prefers low leverage")).toMatchObject({
      ok: true,
      entry: { body: "prefers low leverage", source: "user", sourceBotId: null, revision: 1 },
    });
    const saved = write(service, bot.botId, "save_profile_entry", {
      body: "likes BTC",
      origin: "user_stated",
    });
    if (!saved.result.ok) throw new Error("unexpected");
    expect(service.update(saved.result.change.entryId, "likes BTC and ETH")).toMatchObject({
      ok: true,
      entry: { body: "likes BTC and ETH", source: "user", sourceBotId: null, revision: 2 },
    });
    expect(service.update("missing", "x")).toEqual({ ok: false, error: "entry_not_found" });
  });

  it("快照带来源 bot 的当前名字；bot 删后为 null；已用 % 取两个上限里较高的", () => {
    const { service, repos } = harness();
    const bot = seedBot(repos);
    write(service, bot.botId, "save_profile_entry", { body: "likes BTC", origin: "user_stated" });
    expect(service.snapshot()).toMatchObject({
      entries: [{ sourceBotId: bot.botId, sourceBotName: "Scout" }],
      usedPercent: 2,
    });
    repos.bots.delete(bot.botId);
    expect(service.snapshot().entries[0]).toMatchObject({ sourceBotId: null, sourceBotName: null });
    service.add("长".repeat(280));
    expect(service.snapshot().usedPercent).toBeGreaterThan(4);
  });

  it("删：硬删连失效链；不存在 / 已失效 → false", () => {
    const { service, repos } = harness();
    const bot = seedBot(repos);
    const first = write(service, bot.botId, "save_profile_entry", {
      body: "v1",
      origin: "user_stated",
    });
    if (!first.result.ok) throw new Error("unexpected");
    const second = write(service, bot.botId, "save_profile_entry", {
      body: "v2",
      replacesEntryId: first.result.change.entryId,
      origin: "user_stated",
    });
    if (!second.result.ok) throw new Error("unexpected");
    expect(service.remove(first.result.change.entryId)).toBe(false);
    expect(service.remove(second.result.change.entryId)).toBe(true);
    expect(repos.profile.get(first.result.change.entryId)).toBeNull();
    expect(service.remove(second.result.change.entryId)).toBe(false);
  });

  it("请求体：去首尾空白后 1~280 字（按码点）", () => {
    expect(ProfileEntryRequestSchema.safeParse({ body: "🚀".repeat(280) }).success).toBe(true);
    expect(ProfileEntryRequestSchema.safeParse({ body: "x".repeat(281) }).success).toBe(false);
    expect(ProfileEntryRequestSchema.safeParse({ body: "   " }).success).toBe(false);
    expect(ProfileEntryRequestSchema.parse({ body: " a " })).toEqual({ body: "a" });
  });
});

describe("ProfileService：注入 system prompt", () => {
  it("在效条目按 updated_at 全量（改过的排到后面），带短 id（id 尾 8 位）", () => {
    const { service, advance } = harness();
    const a = service.add("likes BTC");
    advance(1000);
    service.add("low risk");
    advance(1000);
    if (a.ok) service.update(a.entry.entryId, "likes BTC and ETH");
    expect(service.promptEntries()).toEqual([
      { shortId: "id-002".slice(-8), body: "low risk" },
      { shortId: "id-001".slice(-8), body: "likes BTC and ETH" },
    ]);
  });
});
