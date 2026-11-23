import type { LoadedSkillVersion } from "@sigla/agent-tooling";

import { sha256Hex } from "../../domain/skills/content/skillContent";
import { scanSkillDraft } from "../../domain/skills/content/skillScan";
import { isOfficialSkillName } from "../../domain/skills/official/officialSkills";
import type { SkillApprovalFacts, SkillRunFacts } from "../../domain/skills/skillHostPorts";
import type { SkillDetail } from "../../domain/skills/skillProtocol";
import type { SkillDraft } from "../../domain/skills/skillRules";
import {
  SKILL_AUTO_WRITE_WINDOW_MS,
  SKILL_BOT_WRITES_PER_RUN,
  skillBotWriteDraft,
  skillFieldChanges,
  skillWriteCardRejection,
  skillWriteDecision,
} from "../../domain/skills/usage/skillBotWrite";
import {
  decodeSkillWriteOutcome,
  SAVE_SKILL_TOOL,
  type SkillBotWriteRejection,
  type SkillWriteOutcome,
} from "../../domain/skills/usage/skillWriteProtocol";
import {
  SaveSkillInputSchema,
  skillUndoneResult,
  skillWriteIntentName,
  skillWriteIntentOrigin,
  SkillWriteIntentSchema,
  skillWriteRejected,
  skillWrittenResult,
  type SkillWriteIntent,
} from "../../domain/tools/saveSkillTool";
import type {
  SkillBotActor,
  SkillRepository,
} from "../../infrastructure/sqlite/repositories/skills/SkillRepository";
import { exportDraftOf, type SkillDraftWriter } from "./SkillDraftWriter";
import type {
  SkillBotWriteAdmission,
  SkillBotWriteIntentRejection,
  SkillServiceDeps,
  SkillUndoResult,
} from "./skillServiceTypes";

// bot 自写 skill（ADR-0307 §8，SIGLA-2489 / SIGLA-2490）：准入与判定（聊天 Run、写开关、每 Run 上限、每 Run 至多一次提议、同名被拒不再出卡、滚动
// 24 h 自动写窗口）全在这里，Worker 壳只做装配；`save_skill` 入参 → 审批意图；执行审批（当场放行与确认卡批准同一个执行）；撤销。

/** 准入要看的 Run 事实：补不出 Run（驱逐重跑等）→ null，按 fail-closed 进卡。 */
export type SkillBotWriteRun = SkillRunFacts;

export class SkillBotWrites {
  private readonly deps: SkillServiceDeps;
  private readonly writer: SkillDraftWriter;

  constructor(deps: SkillServiceDeps, writer: SkillDraftWriter) {
    this.deps = deps;
    this.writer = writer;
  }

  private get skills(): SkillRepository {
    return this.deps.skills();
  }

  /**
   * `save_skill` 的准入与判定（§8，判定在 harness 不在模型）：只给聊天 Run（其余来源本不挂，臆造调用 `not_allowed`）；所有者关了开关 / 本 Run 已
   * 成功 {@link SKILL_BOT_WRITES_PER_RUN} 次 / 入参与目标的检查不过 → `rejected`；然后按 {@link skillWriteDecision} 当场写或进卡。进卡前：所有者在
   * 本 Run 已拒过同名的卡 → `skill_write_declined`；bot 提议且本 Run 已提议过 → `skill_suggestion_limit`。`origin` 由模型在入参里声明，只在未污染
   * Run 采信（污染 Run 恒进卡）。
   */
  admitBotWrite(
    input: unknown,
    context: {
      readonly botId: string;
      readonly run: SkillBotWriteRun | null;
      readonly tainted: boolean;
    },
  ): SkillBotWriteAdmission {
    const { botId, run, tainted } = context;
    if (run !== null && run.source !== "user") return { kind: "not_allowed" };
    if (!this.skills.botWritesEnabled()) return admissionRejected("skill_writes_disabled");
    if (run !== null && this.successfulWrites(run.runId) >= SKILL_BOT_WRITES_PER_RUN) {
      return admissionRejected("skill_write_run_limit");
    }
    const intent = this.botWriteIntent(input, {
      loaded: run?.loadedSkills ?? [],
      untrusted: tainted,
    });
    if ("ok" in intent) return admissionRejected(intent.error, intent.skillId);
    const now = this.deps.now?.() ?? new Date();
    const decision = skillWriteDecision({
      run,
      tainted,
      origin: intent.origin,
      autoWritesInWindow: this.skills.botWritesSince(
        new Date(now.getTime() - SKILL_AUTO_WRITE_WINDOW_MS).toISOString(),
      ),
    });
    if (decision.mode === "auto") return { kind: "auto", intent };
    const rejected = skillWriteCardRejection(
      { origin: intent.origin, name: intent.draft.name.toLowerCase() },
      run === null ? [] : this.priorCards(botId, run.runId),
    );
    if (rejected !== null) return admissionRejected(rejected);
    return { kind: "approval", intent, reasonCodes: decision.reasonCodes };
  }

  /**
   * `save_skill` 入参 → 存进审批的意图（ADR-0307 §8）：修改须是本 Run 已加载集合里的当前版本（`not_loaded`）、没锁定（`skill_locked`）；
   * 新建撞名回已有 id（`name_taken`）；正文 `edits` 唯一匹配；草稿过字段规则（与编辑器同一份）、需要的连接只认官方目录、确定性扫描（按写出后
   * 的信任定档）。库状态不在入参里。意图里存套用后的完整草稿（不含透传字段）。
   */
  botWriteIntent(
    input: unknown,
    context: {
      readonly loaded: readonly LoadedSkillVersion[];
      /** 写出的版本会不会不可信（污染 Run）：扫描按不可信档。 */
      readonly untrusted: boolean;
    },
  ): SkillWriteIntent | SkillBotWriteIntentRejection {
    const parsed = SaveSkillInputSchema.safeParse(input);
    if (!parsed.success) return botReject("invalid_input");
    const { skillId, baseVersion, changeNote, origin, ...changes } = parsed.data;
    const target = this.writeTarget(skillId, baseVersion, context.loaded);
    if ("ok" in target) return target;
    const { existing } = target;
    const current = existing === null ? null : exportDraftOf(existing);
    const merged = skillBotWriteDraft(current, changes);
    if (!("ok" in merged)) return botReject(merged.error);
    const nameRejected = this.nameRejection(merged.draft.name, existing);
    if (nameRejected !== null) return nameRejected;
    const checked = this.writer.checkedDraft(merged.draft);
    if (!checked.ok) return botReject("invalid_draft");
    const { draft } = checked;
    if (current !== null && sameVersionContent(current, draft)) return botReject("invalid_input");
    const untrusted = context.untrusted || existing?.trust === "untrusted";
    if (scanSkillDraft(draft, { trusted: !untrusted }).verdict === "rejected") {
      return botReject("skill_scan_rejected");
    }
    const content = {
      name: draft.name,
      title: draft.title,
      description: draft.description,
      body: draft.body,
      references: [...draft.references],
      requiredConnections: [...draft.requiredConnections],
    };
    return existing === null
      ? { op: "create", origin, changeNote, draft: content }
      : {
          op: "update",
          origin,
          changeNote,
          draft: content,
          skillId: existing.skillId,
          baseVersion: existing.currentVersion,
        };
  }

  /**
   * 执行一张 bot 自写审批里存的意图（当场放行与确认卡批准同一个执行）：`origin = bot_write`、写入者 = bot（显示名快照 + Run + 线程）、派生自 =
   * 该 Run 已加载的全部 skill 版本；污染来源 = 审批上的（谱系照常并入父版本）。执行时再核一次锁定与 `baseVersion`（确认卡批准时 skill 已被
   * 改过 → `skill_changed`）。`catalogDescription` = 确认卡上所有者补的目录描述（SIGLA-2490，已由调用方规范化），与新版本同一事务写入。
   */
  async applyBotWrite(
    approval: SkillApprovalFacts,
    context: {
      readonly actor: SkillBotActor;
      readonly derivedFrom: readonly LoadedSkillVersion[];
      readonly catalogDescription?: string;
    },
  ): Promise<SkillWriteOutcome> {
    const intent = SkillWriteIntentSchema.parse(approval.intent);
    const existing = intent.op === "update" ? this.skills.get(intent.skillId) : null;
    if (intent.op === "update") {
      if (existing === null) return skillWriteRejected("skill_not_found");
      if (existing.locked) return skillWriteRejected("skill_locked", existing.skillId);
    }
    const draft: SkillDraft = {
      ...intent.draft,
      ...(existing === null ? {} : { passthrough: existing.passthrough }),
    };
    const writtenTaint = [...approval.taintSources];
    const untrusted = writtenTaint.length > 0 || existing?.trust === "untrusted";
    const outcome = await this.writer.write(draft, {
      ...(intent.op === "update"
        ? { skillId: intent.skillId, baseVersion: intent.baseVersion }
        : {}),
      origin: "bot_write",
      actor: context.actor,
      derivedFrom: context.derivedFrom,
      writtenTaint,
      scan: scanSkillDraft(draft, { trusted: !untrusted }),
      changeNote: intent.changeNote,
      ...(await catalogDescriptionWrite(context.catalogDescription)),
    });
    if (!outcome.ok) return this.applyRejected(outcome.error, draft);
    return writtenResult(intent, existing, draft, outcome.skill);
  }

  /**
   * 撤销一次 bot 自写（§7.3 undo，回执上的 Undo）：写的那一版仍是当前版本才行（否则 `skill_changed`，界面换「Changed since · View history」）。
   * bot 新建的（只有 v1）= 硬删；修改的 = 恢复到父版本（`origin = restore`）。成功回补上 `undoneAt` 的新结果，调用方写回审批并重挂回执锚点。
   */
  undoBotWrite(approval: SkillApprovalFacts, undoneAt: string): SkillUndoResult {
    const outcome =
      approval.status === "executed" ? decodeSkillWriteOutcome(approval.result) : null;
    if (outcome === null || !outcome.ok) return { ok: false, error: "approval_not_found" };
    if (outcome.undoneAt !== null) return { ok: false, error: "already_undone" };
    const { change } = outcome;
    const current = this.skills.get(change.skillId);
    if (current === null || current.currentVersion !== change.version) {
      return { ok: false, error: "skill_changed" };
    }
    if (change.kind === "created" || change.parentVersion === null) {
      if (current.currentVersion !== 1 || this.skills.hardDelete(change.skillId) === null) {
        return { ok: false, error: "skill_changed" };
      }
      return { ok: true, result: skillUndoneResult(change, undoneAt), deleted: true };
    }
    const restored = this.writer.restore(change.skillId, {
      version: change.parentVersion,
      baseVersion: change.version,
    });
    if (!restored.ok) return { ok: false, error: "skill_changed" };
    return { ok: true, result: skillUndoneResult(change, undoneAt), deleted: false };
  }

  /** 修改的目标：须存在、没锁定、是本 Run 已加载的当前版本；新建不带 `baseVersion`。 */
  private writeTarget(
    skillId: string | undefined,
    baseVersion: number | undefined,
    loaded: readonly LoadedSkillVersion[],
  ): { readonly existing: SkillDetail | null } | SkillBotWriteIntentRejection {
    if (skillId === undefined) {
      return baseVersion === undefined ? { existing: null } : botReject("invalid_input");
    }
    const existing = this.skills.get(skillId);
    if (existing === null) return botReject("skill_not_found");
    if (existing.locked) return botReject("skill_locked", existing.skillId);
    const isLoaded = loaded.some(
      (item) => item.skillId === existing.skillId && item.version === existing.currentVersion,
    );
    if (baseVersion !== existing.currentVersion || !isLoaded) {
      return botReject("not_loaded", existing.skillId);
    }
    return { existing };
  }

  /** 撞名：别的所有者 skill 回它的 id；官方 key 与所有者 skill 共用 name 命名空间（§2 / §10），bot 也不能新建 / 改名成官方 key。 */
  private nameRejection(
    name: string,
    existing: SkillDetail | null,
  ): SkillBotWriteIntentRejection | null {
    const lower = name.toLowerCase();
    const taken = this.skills
      .list()
      .find((skill) => skill.name.toLowerCase() === lower && skill.skillId !== existing?.skillId);
    if (taken !== undefined) return botReject("name_taken", taken.skillId);
    if (isOfficialSkillName(name) && existing?.name.toLowerCase() !== lower) {
      return botReject("name_taken");
    }
    return null;
  }

  private applyRejected(error: string, draft: SkillDraft): SkillWriteOutcome {
    switch (error) {
      case "name_taken": {
        const taken = this.skills
          .list()
          .find((skill) => skill.name.toLowerCase() === draft.name.toLowerCase());
        return skillWriteRejected("name_taken", taken?.skillId ?? null);
      }
      case "skill_changed":
      case "skill_not_found":
      case "skill_quota_exceeded":
        return skillWriteRejected(error);
      default:
        return skillWriteRejected("internal");
    }
  }

  private successfulWrites(runId: string): number {
    const runs = this.deps.runs;
    if (runs === undefined) throw new Error("SkillService: runs port not configured");
    return runs().countSuccessfulToolCalls(runId, SAVE_SKILL_TOOL);
  }

  /** 本 Run 已出过的 skill 写卡（任意状态）。 */
  private priorCards(botId: string, runId: string) {
    const approvals = this.deps.approvals;
    if (approvals === undefined) throw new Error("SkillService: approvals port not configured");
    return approvals()
      .listBySourceRun(botId, runId, SAVE_SKILL_TOOL)
      .map((approval) => ({
        status: approval.status,
        origin: skillWriteIntentOrigin(approval.intent),
        name: skillWriteIntentName(approval.intent),
      }));
  }
}

function botReject(
  error: SkillBotWriteRejection,
  skillId: string | null = null,
): SkillBotWriteIntentRejection {
  return { ok: false, error, skillId };
}

function admissionRejected(
  error: SkillBotWriteRejection,
  skillId: string | null = null,
): SkillBotWriteAdmission {
  return { kind: "rejected", error, skillId };
}

/** 确认卡上补的目录描述 → 随版本一起写的形状（hash 事务外算好）；没补 → 空。 */
async function catalogDescriptionWrite(text: string | undefined) {
  return text === undefined ? {} : { catalogDescription: { text, sha256: await sha256Hex(text) } };
}

/** 写成的那一版的结果（修改时附字段 diff 摘要）。 */
function writtenResult(
  intent: SkillWriteIntent,
  existing: SkillDetail | null,
  draft: SkillDraft,
  skill: SkillDetail,
): SkillWriteOutcome {
  return skillWrittenResult({
    kind: existing === null ? "created" : "updated",
    skillId: skill.skillId,
    name: skill.name,
    title: skill.title,
    version: skill.currentVersion,
    parentVersion: existing?.currentVersion ?? null,
    changeNote: intent.changeNote,
    fields:
      existing === null
        ? []
        : skillFieldChanges(
            { ...exportDraftOf(existing), title: existing.title },
            { ...draft, title: draft.title === "" ? null : draft.title },
          ),
  });
}

/** 两份草稿的版本内容（不含透传字段）是否相同：bot 的改动套完没变就不出版本。 */
function sameVersionContent(a: SkillDraft, b: SkillDraft): boolean {
  const content = (draft: SkillDraft) =>
    JSON.stringify([
      draft.name,
      draft.title,
      draft.description,
      draft.body,
      [...draft.references].sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0)),
      draft.requiredConnections,
    ]);
  return content(a) === content(b);
}
