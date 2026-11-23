// bot 自写 skill 的线上形状（ADR-0307 §8，SIGLA-2489）：`save_skill` 的 tool 输出、存进审批的执行结果（回执 / 撤销回包同形）与带守卫解码。
// 零运行时依赖（只用 wireGuards），经 `.` 门给两壳、经 `/server` 门给 Worker。
import type { SkillInContext, TaintSource } from "@sigla/agent-tooling";
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

export const SAVE_SKILL_TOOL = "save_skill";

/**
 * `save_skill` 进确认卡时的即时输出（形状同核心写管线的 `awaiting_approval` 输出：审批 id、意图 = 套用后的完整草稿、理由码、污染来源、在场
 * skill、截止；壳按它出 `persistent_change` 卡）。核心的 `AwaitingApprovalOutput` 结构化满足它；skills 不 import 核心，自持这份形状。
 */
export interface SkillWriteAwaitingOutput {
  readonly status: "awaiting_approval";
  readonly approvalId: string;
  readonly kind: string;
  readonly intent: unknown;
  readonly preview: unknown;
  readonly reasonCodes: readonly string[];
  readonly executionTargets: readonly string[];
  readonly taintSources?: readonly TaintSource[];
  readonly skillsInContext?: readonly SkillInContext[];
  readonly deadline: string;
  /** 同一意图已有一张待确认的卡：没新建，复用那张。 */
  readonly duplicate: boolean;
  readonly message: string;
}

/**
 * 没写成的原因：
 * - 入参：`invalid_input`（组合不对）· `invalid_draft`（字段规则）· `edit_not_unique` / `edit_not_found`（正文替换没唯一匹配）；
 * - 目标：`skill_not_found` · `not_loaded`（要改的版本不是当前版本、或本 Run 没读过它）· `name_taken`（撞名，带已有 id）· `skill_locked`；
 * - 闸：`skill_scan_rejected`（确定性扫描拒收档）· `skill_quota_exceeded`（库级配额）· `skill_write_run_limit`（本 Run 已成功 2 次）·
 *   `skill_writes_disabled`（所有者关了「允许 bot 写 skill」：tool 本不挂，模型臆造调用照样拒）·
 *   `skill_write_declined`（所有者在本 Run 已拒过同名 skill 的确认卡，同 Run 同名不再出卡，SIGLA-2490）·
 *   `skill_suggestion_limit`（本 Run 已有一次 bot 提议，每 Run 至多一次由 harness 强制）；
 * - 执行时：`skill_changed`（执行前 skill 被改过）· `internal`。
 */
export const SKILL_BOT_WRITE_REJECTIONS = [
  "invalid_input",
  "invalid_draft",
  "edit_not_unique",
  "edit_not_found",
  "skill_not_found",
  "not_loaded",
  "name_taken",
  "skill_locked",
  "skill_scan_rejected",
  "skill_quota_exceeded",
  "skill_write_run_limit",
  "skill_writes_disabled",
  "skill_write_declined",
  "skill_suggestion_limit",
  "skill_changed",
  "internal",
] as const;
export type SkillBotWriteRejection = (typeof SKILL_BOT_WRITE_REJECTIONS)[number];

export const SKILL_FIELD_CHANGE_FIELDS = [
  "name",
  "title",
  "description",
  "body",
  "reference",
  "requiredConnections",
] as const;

/** 回执上的字段 diff 摘要的一项（修改时附）。 */
export interface SkillFieldChangeView {
  readonly field: (typeof SKILL_FIELD_CHANGE_FIELDS)[number];
  readonly path: string | null;
  readonly added: number;
  readonly removed: number;
}

/** 写成的那一版。 */
export interface SkillWriteChange {
  readonly kind: "created" | "updated";
  readonly skillId: string;
  readonly name: string;
  readonly title: string | null;
  readonly version: number;
  /** 修改前的版本；新建 null。 */
  readonly parentVersion: number | null;
  /** 只给所有者看（回执灰字），模型读到的是 `message`。 */
  readonly changeNote: string;
  /** 修改的字段摘要；新建为空。 */
  readonly fields: readonly SkillFieldChangeView[];
}

export type SkillWriteOutcome =
  | {
      readonly ok: true;
      readonly change: SkillWriteChange;
      /** 所有者撤销的时刻；null = 没撤销。 */
      readonly undoneAt: string | null;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly error: SkillBotWriteRejection;
      readonly message: string;
      /** `name_taken` 时已有那份的 id；其余 null。 */
      readonly skillId: string | null;
    };

/** `save_skill` 给模型的即时输出。 */
export type SaveSkillOutput =
  /** 当场写了（或执行时没写成）：结果挂在审批上，撤销后回执里换成撤销后的结果。 */
  | {
      readonly status: "saved" | "not_saved";
      readonly approvalId: string;
      readonly result: SkillWriteOutcome;
      readonly message: string;
    }
  /**
   * 进确认卡（bot 提议 / 污染 Run / 24 h 自动写已满，SIGLA-2490）：与其他写 tool 同一形状（审批 id、意图 = 套用后的完整草稿、理由码、污染
   * 来源、在场 skill、截止），壳据此出 `persistent_change` 卡。
   */
  | SkillWriteAwaitingOutput
  /** 行为 eval 的替身（不建审批）。 */
  | { readonly status: "awaiting_approval"; readonly message: string }
  /** 判定前就拒了（什么都没建）。 */
  | {
      readonly status: "rejected";
      readonly error: SkillBotWriteRejection;
      readonly message: string;
      readonly skillId: string | null;
    };

function decodeFieldChange(value: unknown): SkillFieldChangeView | null {
  if (
    !isRecord(value) ||
    !isOneOf(SKILL_FIELD_CHANGE_FIELDS, value["field"]) ||
    (value["path"] !== null && typeof value["path"] !== "string") ||
    typeof value["added"] !== "number" ||
    typeof value["removed"] !== "number"
  )
    return null;
  return {
    field: value["field"],
    path: value["path"],
    added: value["added"],
    removed: value["removed"],
  };
}

export function decodeSkillWriteChange(value: unknown): SkillWriteChange | null {
  if (
    !isRecord(value) ||
    (value["kind"] !== "created" && value["kind"] !== "updated") ||
    typeof value["skillId"] !== "string" ||
    typeof value["name"] !== "string" ||
    (value["title"] !== null && typeof value["title"] !== "string") ||
    typeof value["version"] !== "number" ||
    (value["parentVersion"] !== null && typeof value["parentVersion"] !== "number") ||
    typeof value["changeNote"] !== "string" ||
    !Array.isArray(value["fields"])
  )
    return null;
  const fields = (value["fields"] as unknown[]).map(decodeFieldChange);
  if (fields.some((field) => field === null)) return null;
  return {
    kind: value["kind"],
    skillId: value["skillId"],
    name: value["name"],
    title: value["title"],
    version: value["version"],
    parentVersion: value["parentVersion"],
    changeNote: value["changeNote"],
    fields: fields as SkillFieldChangeView[],
  };
}

/** 写成了 / 没写成两种形状；别的 → null。服务端从审批表读回、客户端从 tool 输出 / 回执读到的都走这一份。 */
export function decodeSkillWriteOutcome(value: unknown): SkillWriteOutcome | null {
  if (!isRecord(value) || typeof value["message"] !== "string") return null;
  const message = value["message"];
  if (value["ok"] === true) {
    const change = decodeSkillWriteChange(value["change"]);
    const undoneAt = value["undoneAt"];
    if (change === null || (undoneAt !== null && typeof undoneAt !== "string")) return null;
    return { ok: true, change, undoneAt, message };
  }
  const skillId = value["skillId"] ?? null;
  return value["ok"] === false &&
    isOneOf(SKILL_BOT_WRITE_REJECTIONS, value["error"]) &&
    (skillId === null || typeof skillId === "string")
    ? { ok: false, error: value["error"], message, skillId }
    : null;
}
