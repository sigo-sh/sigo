import { taintsContext } from "@sigla/agent-tooling";
import {
  awaitingApprovalOutput,
  profileAutoWriteOutput,
  profileWriteDecision,
  type ProfileToolName,
} from "@sigla/bot/server";
import {
  connectionGrantIntentOf,
  DEFAULT_WRITE_MODE,
  HL_CONNECTION_ID,
  type GrantLevel,
  type ProposeConnectionGrantInput,
  type WriteMode,
} from "@sigla/connectors/server";
import {
  SAVE_SKILL_TOOL,
  saveSkillAutoWriteOutput,
  saveSkillAwaitingOutput,
  saveSkillRejectedOutput,
  type SaveSkillOutput,
} from "@sigla/skills/server";

import { connectorTitle, connectorWritable } from "../../botConnections";
import type { RunContext } from "../runContext";

// propose 类的意图解析（连接授予）与画像 / skill 自写（从 `approvals.ts` 拆出，ADR-0218 写管线同一套：tool 只构造意图，
// 审批后才执行）。

export class ProposalWriteExecutors {
  private readonly ctx: RunContext;

  constructor(ctx: RunContext) {
    this.ctx = ctx;
  }

  /** `propose_connection_grant` 的意图：本 bot 授予了的连接（含品牌名、有没有写 tool）里按别名找。 */
  connectionGrantIntent(
    input: ProposeConnectionGrantInput,
    grants: ReadonlyMap<string, { readonly level: GrantLevel; readonly writeMode?: WriteMode }>,
  ): ReturnType<typeof connectionGrantIntentOf> {
    const candidates = this.ctx.deps
      .db()
      .connections.list()
      .flatMap((connection) => {
        const grant = grants.get(connection.connectionId);
        return grant === undefined
          ? []
          : [
              {
                connection,
                level: grant.level,
                writeMode: grant.writeMode ?? DEFAULT_WRITE_MODE,
                title: connectorTitle(connection.connectorId),
                writable: connectorWritable(connection.connectorId),
              },
            ];
      });
    return connectionGrantIntentOf(input, candidates, HL_CONNECTION_ID);
  }

  /**
   * 画像写入（ADR-0242 §13，SIGLA-2022）：判定在 harness（`profileWriteDecision`），不在模型。当场写的照样建一张审批（`policy` 放行，
   * 撤销与摘要回执都挂在它上），回 `saved` / `not_saved`；否则进确认卡。Routine 来源本就不挂这两个 tool，模型臆造调用照样拒。
   */
  async requestProfileWrite(
    session: string,
    tool: ProfileToolName,
    input: unknown,
    toolCallId: string,
  ): Promise<unknown> {
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    if (bot === null) throw new Error("bot no longer exists");
    const runId = this.ctx.currentRunId(bot, toolCallId);
    const run = runId === null ? null : db.runs.get(runId);
    const inFlight = this.ctx.gate.inFlight(toolCallId);
    const fail = (
      code: "invalid_input" | "not_allowed" | "internal",
      message: string,
      cause?: unknown,
    ): Error => {
      if (inFlight !== undefined) inFlight.notes.errorCode = code;
      return new Error(`${code}: ${message}`, { cause });
    };
    if (run?.source === "routine") throw fail("not_allowed", "routines cannot change the profile");
    const intent = this.ctx.deps.profile().intentFor(tool, input);
    if ("ok" in intent) throw fail("invalid_input", intent.message);
    const taintSources = await this.ctx.contextTaintSources(bot, run);
    const decision = profileWriteDecision({
      run,
      tainted: taintsContext(taintSources),
      origin: intent.origin,
    });
    const request = {
      botId: bot.botId,
      kind: "persistent_change",
      action: tool,
      intent,
      sourceRunId: run?.runId ?? null,
      sourceToolCallId: toolCallId,
      taintSources,
      skillsInContext: await this.ctx.contextSkillsInContext(bot, run),
    } as const;
    try {
      if (decision.mode === "auto") {
        const done = await this.ctx.deps.approvals().executeWithinPolicy(request);
        // 同一意图已有一张等人确认的卡：不当场写，复用那张
        if (done.duplicate) return awaitingApprovalOutput(done.approval, true);
        const output = profileAutoWriteOutput(done.approval);
        if (!output.result.ok && inFlight !== undefined)
          inFlight.notes.errorCode = output.result.error;
        return output;
      }
      const requested = await this.ctx.deps.approvals().request({
        ...request,
        reasonCodes: decision.reasonCodes,
      });
      return awaitingApprovalOutput(requested.approval, requested.duplicate);
    } catch (error) {
      throw fail("internal", "the profile change could not be recorded", error);
    }
  }

  /**
   * bot 自写 skill（ADR-0307 §8，SIGLA-2489）：准入与判定全在 `SkillService.admitBotWrite`（聊天 Run 才收、写开关、每 Run 上限、每 Run 至多一次
   * 提议、同名被拒不再出卡、24 h 自动写窗口）；这里只装配 Run 与污染来源、按判定建审批。当场写的照样建一张审批（`policy` 放行，回执与撤销挂在
   * 它上），回 `saved` / `not_saved`；进卡的建 `persistent_change` 确认卡（SIGLA-2490，24 h 截止），回 `awaiting_approval`。写出的污染 = 审批上的
   * 污染来源（执行时并入父版本）。
   */
  async requestSkillWrite(
    session: string,
    input: unknown,
    toolCallId: string,
  ): Promise<SaveSkillOutput> {
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    if (bot === null) throw new Error("bot no longer exists");
    const runId = this.ctx.currentRunId(bot, toolCallId);
    const run = runId === null ? null : db.runs.get(runId);
    const inFlight = this.ctx.gate.inFlight(toolCallId);
    const taintSources = await this.ctx.contextTaintSources(bot, run);
    const admission = this.ctx.deps.skills().admitBotWrite(input, {
      botId: bot.botId,
      run,
      tainted: taintsContext(taintSources),
    });
    if (admission.kind === "not_allowed") {
      if (inFlight !== undefined) inFlight.notes.errorCode = "not_allowed";
      throw new Error("not_allowed: only chat runs can save skills");
    }
    if (admission.kind === "rejected") {
      if (inFlight !== undefined) inFlight.notes.errorCode = admission.error;
      return saveSkillRejectedOutput(admission.error, admission.skillId);
    }
    const request = {
      botId: bot.botId,
      kind: "persistent_change",
      action: SAVE_SKILL_TOOL,
      intent: admission.intent,
      sourceRunId: run?.runId ?? null,
      sourceToolCallId: toolCallId,
      taintSources,
      skillsInContext: await this.ctx.contextSkillsInContext(bot, run),
    } as const;
    if (admission.kind === "approval") {
      try {
        const requested = await this.ctx.deps.approvals().request({
          ...request,
          reasonCodes: admission.reasonCodes,
        });
        return saveSkillAwaitingOutput(
          awaitingApprovalOutput(requested.approval, requested.duplicate),
          requested.duplicate,
        );
      } catch (error) {
        if (inFlight !== undefined) inFlight.notes.errorCode = "internal";
        throw new Error("internal: the skill change could not be recorded", { cause: error });
      }
    }
    try {
      const done = await this.ctx.deps.approvals().executeWithinPolicy(request);
      // 同一意图已有一张等人确认的卡：不当场写，复用那张
      if (done.duplicate) {
        return saveSkillAwaitingOutput(awaitingApprovalOutput(done.approval, true), true);
      }
      const output = saveSkillAutoWriteOutput(done.approval);
      if (output.status === "not_saved" && inFlight !== undefined && "result" in output) {
        inFlight.notes.errorCode = output.result.ok ? "internal" : output.result.error;
      }
      return output;
    } catch (error) {
      if (inFlight !== undefined) inFlight.notes.errorCode = "internal";
      throw new Error("internal: the skill could not be saved", { cause: error });
    }
  }
}
