// bot 自写 skill 的准入与判定（ADR-0307 §8，SIGLA-2479 review H1 / S2）：策略在 SkillService，不在 Worker 壳——聊天 Run 才收、写开关、每 Run 成功
// 上限、同名被拒不再出卡、每 Run 至多一次 bot 提议、滚动 24 h 自动写窗口按注入的时钟。真实 schema + 真实 repository（node:sqlite 替身）。
import { describe, expect, it } from "vitest";

import type { RunSource } from "@sigla/agent-tooling";

import type { SkillApprovalFacts, SkillRunFacts } from "../../domain/skills/skillHostPorts";
import { SAVE_SKILL_TOOL } from "../../domain/skills/usage/skillWriteProtocol";
import { seedBot, setup } from "../../infrastructure/sqlite/__fixtures__/skillsDbHarness";
import { SkillService } from "./SkillService";

const SAVE = {
  name: "funding-review",
  description: "Review funding on open positions.",
  body: "1. List positions.\n2. Check funding.",
  changeNote: "Saved the funding review steps.",
};

interface FakeRun extends SkillRunFacts {
  readonly botId: string;
  successfulWrites: number;
}

interface FakeApproval extends SkillApprovalFacts {
  readonly botId: string;
  readonly runId: string;
  readonly action: string;
}

/** 宿主 Run / 审批的内存替身（真实的 `RunRepository` / `ApprovalRepository` 在 `@sigla/bot`，skills 只认端口）。 */
function harness() {
  const { repos, host, now, advance } = setup();
  const bot = seedBot(host);
  const runs = new Map<string, FakeRun>();
  const approvals: FakeApproval[] = [];
  const service = new SkillService({
    skills: () => repos.skills,
    grants: () => ({}),
    isOfficialConnector: () => true,
    stateEvents: () => [],
    now,
    runs: () => ({
      countSuccessfulToolCalls: (runId, tool) =>
        tool === SAVE_SKILL_TOOL ? (runs.get(runId)?.successfulWrites ?? 0) : 0,
    }),
    approvals: () => ({
      listBySourceRun: (botId, runId, action) =>
        approvals.filter(
          (approval) =>
            approval.botId === botId && approval.runId === runId && approval.action === action,
        ),
    }),
  });
  const startRun = (runId: string, source: RunSource = "user") => {
    const run: FakeRun = {
      runId,
      botId: bot.botId,
      source,
      customContext: false,
      loadedSkills: [],
      successfulWrites: 0,
    };
    runs.set(runId, run);
    return run;
  };
  const admit = (runId: string, input: unknown, tainted = false) =>
    service.admitBotWrite(input, { botId: bot.botId, run: runs.get(runId) ?? null, tainted });
  /** 本 Run 出过一张 skill 写卡（意图取准入给的那份）。 */
  const card = (runId: string, input: unknown, status?: "denied") => {
    // 污染 Run 里所有者要求的也进卡：借它出一张卡
    const admission = admit(runId, input, true);
    if (admission.kind !== "approval") throw new Error(`expected approval, got ${admission.kind}`);
    approvals.push({
      id: `approval-${String(approvals.length + 1)}`,
      botId: bot.botId,
      runId,
      action: SAVE_SKILL_TOOL,
      status: status ?? "pending",
      intent: admission.intent,
      result: null,
      taintSources: [],
    });
  };
  const succeed = (runId: string) => {
    const run = runs.get(runId);
    if (run !== undefined) run.successfulWrites += 1;
  };
  return { service, repos, bot, startRun, admit, card, succeed, advance };
}

const userAsked = (name = SAVE.name) => ({ ...SAVE, name, origin: "user_requested" });
const botSuggested = (name = SAVE.name) => ({ ...SAVE, name, origin: "bot_suggested" });

describe("SkillService.admitBotWrite（ADR-0307 §8）", () => {
  it("只收聊天 Run：Routine 来源的调用 not_allowed", () => {
    const h = harness();
    h.startRun("r1", "routine");
    expect(h.admit("r1", userAsked())).toEqual({ kind: "not_allowed" });
  });

  it("所有者关了「允许 bot 写 skill」→ skill_writes_disabled", () => {
    const h = harness();
    h.startRun("r1");
    h.service.setBotWritesEnabled(false);
    expect(h.admit("r1", userAsked())).toMatchObject({
      kind: "rejected",
      error: "skill_writes_disabled",
    });
  });

  it("未污染聊天 Run、所有者要求 → 当场写；本 Run 已成功 2 次 → skill_write_run_limit", () => {
    const h = harness();
    h.startRun("r1");
    expect(h.admit("r1", userAsked())).toMatchObject({ kind: "auto" });
    h.succeed("r1");
    h.succeed("r1");
    expect(h.admit("r1", userAsked("another"))).toMatchObject({
      kind: "rejected",
      error: "skill_write_run_limit",
    });
  });

  it("污染 Run 里所有者要求的也进卡（origin 只在未污染 Run 采信）", () => {
    const h = harness();
    h.startRun("r1");
    expect(h.admit("r1", userAsked(), true)).toMatchObject({
      kind: "approval",
      reasonCodes: expect.arrayContaining(["tainted_context"]) as unknown,
    });
  });

  it("每 Run 至多一次 bot 提议：第二次 bot_suggested → skill_suggestion_limit；所有者要求的照常；下一 Run 重新计", () => {
    const h = harness();
    h.startRun("r1");
    h.card("r1", botSuggested("first-idea"));
    expect(h.admit("r1", botSuggested("second-idea"))).toMatchObject({
      kind: "rejected",
      error: "skill_suggestion_limit",
    });
    expect(h.admit("r1", userAsked("second-idea"))).toMatchObject({ kind: "auto" });
    h.startRun("r2");
    expect(h.admit("r2", botSuggested("second-idea"))).toMatchObject({ kind: "approval" });
  });

  it("所有者在本 Run 拒过同名的卡 → skill_write_declined", () => {
    const h = harness();
    h.startRun("r1");
    h.card("r1", userAsked(), "denied");
    // 污染 Run 才会再进卡；同名被拒过不再出
    expect(h.admit("r1", userAsked(), true)).toMatchObject({
      kind: "rejected",
      error: "skill_write_declined",
    });
  });

  it("滚动 24 h 自动写窗口按注入的时钟：第 11 次转确认卡，窗口过去后恢复当场写", async () => {
    const h = harness();
    h.startRun("r1");
    const actor = {
      botId: h.bot.botId,
      botName: h.bot.name,
      runId: null,
      threadId: h.bot.sessionName,
    };
    for (let index = 0; index < 10; index += 1) {
      const admission = h.admit("r1", userAsked(`skill-${String(index)}`));
      if (admission.kind !== "auto") throw new Error("expected auto");
      const approval = { intent: admission.intent, taintSources: [] } as never;
      await h.service.applyBotWrite(approval, { actor, derivedFrom: [] });
    }
    expect(h.admit("r1", userAsked("one-more"))).toMatchObject({
      kind: "approval",
      reasonCodes: expect.arrayContaining(["skill_auto_write_daily_cap"]) as unknown,
    });
    h.advance(24 * 60 * 60 * 1000 + 1);
    expect(h.admit("r1", userAsked("one-more"))).toMatchObject({ kind: "auto" });
  });
});
