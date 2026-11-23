import { isRecord } from "@sigla/shared-kernel/server";

import type { SkillAuditEventFacts } from "./skillHostPorts";
import { SKILL_INVOCATIONS, type SkillInvocation, type SkillScope } from "./skillProtocol";

// Skill 库状态审计（ADR-0307 §7.5）：所有者级（`bot_id` 为空，删 bot 保留），stage 恒 `skill_state_changed`，detail 记 skill id 与变了的那一项——
// 不记 name、正文。内容变化只在版本表。库页的「最近活动」由这里的视图渲染（skill 名由读的时候按 id 现查）。

/** 哪一项变了。SIGLA-2480 的启停行没有 `field`，按 `enabled` 读。 */
export type SkillStateField = "enabled" | "scope" | "invocation" | "locked" | "catalog_description";

/** 谁改的：所有者亲手（库页 / 详情）· 平台自动（删 bot 致指定集合变空）。 */
export type SkillStateActor = "owner" | "system";

/**
 * 自动停用的原因：`bot_deleted` = 删 bot 后指定集合变空（§3.3）；`scan_rejected` = 加载时扫描命中拒收档（§5.5）；
 * `untrusted_without_catalog_description` = 新当前版本不可信且没有所有者亲写的目录描述（§7.6 不变量 1）。
 */
export const SKILL_AUTO_DISABLE_REASONS = [
  "bot_deleted",
  "scan_rejected",
  "untrusted_without_catalog_description",
] as const;
export type SkillAutoDisableReason = (typeof SKILL_AUTO_DISABLE_REASONS)[number];

/** `skill_state_changed` 的 detail（写入形状）。 */
export type SkillStateChange =
  | {
      readonly skillId: string;
      readonly field: "enabled";
      readonly enabled: boolean;
      readonly actor: SkillStateActor;
      readonly reason?: SkillAutoDisableReason;
      /** `reason = bot_deleted` 时：被删的 bot。 */
      readonly botId?: string;
    }
  | {
      readonly skillId: string;
      readonly field: "scope";
      readonly scope: SkillScope;
      readonly actor: SkillStateActor;
    }
  | {
      readonly skillId: string;
      readonly field: "invocation";
      readonly invocation: SkillInvocation;
      readonly actor: SkillStateActor;
    }
  /** 锁定（§7.5 / §8，SIGLA-2489）。 */
  | {
      readonly skillId: string;
      readonly field: "locked";
      readonly locked: boolean;
      readonly actor: SkillStateActor;
    }
  /** 目录描述（§7.5）：只记 SHA-256，不记原文；null = 清掉了。 */
  | {
      readonly skillId: string;
      readonly field: "catalog_description";
      readonly catalogDescriptionSha256: string | null;
      readonly actor: SkillStateActor;
    };

/**
 * `skill_deleted` 的 detail（§7.5）：skillId、版本数、最后版本的 `contentHash`（官方引用条目没有版本，为 null）、actor。不记 name 与正文。
 */
export interface SkillDeletedAudit {
  readonly skillId: string;
  readonly versions: number;
  readonly lastContentHash: string | null;
  readonly actor: "owner";
}

/** 库页最近活动的一条（线上形状）。 */
export interface SkillActivityView {
  /** 审计事件序号（列表键）。 */
  readonly seq: number;
  readonly at: string;
  readonly skillId: string;
  /** skill 现在的显示名（读的时候按 id 现查；已删为 null）。 */
  readonly label: string | null;
  readonly field: SkillStateField;
  /** 仅 `enabled`。 */
  readonly enabled: boolean | null;
  /** 仅 `scope`：改成了哪种范围；指定 bot 时 `scopeBotIds` 是那组 bot。 */
  readonly scopeMode: SkillScope["mode"] | null;
  readonly scopeBotIds: readonly string[];
  /** 仅 `invocation`。 */
  readonly invocation: SkillInvocation | null;
  /** 仅 `locked`。 */
  readonly locked: boolean | null;
  readonly actor: SkillStateActor;
  readonly reason: SkillAutoDisableReason | null;
  readonly botId: string | null;
}

const isInvocation = (value: unknown): value is SkillInvocation =>
  (SKILL_INVOCATIONS as readonly unknown[]).includes(value);

const isAutoDisableReason = (value: unknown): value is SkillAutoDisableReason =>
  (SKILL_AUTO_DISABLE_REASONS as readonly unknown[]).includes(value);

/** 审计事件 → 最近活动（不是 skill 阶段 / 坏形状的跳过），保持传入顺序。 */
export function skillActivityOf(
  events: readonly SkillAuditEventFacts[],
  labelOf: (skillId: string) => string | null,
): SkillActivityView[] {
  return events.flatMap((event): SkillActivityView[] => {
    if (event.stage !== "skill_state_changed" || !isRecord(event.detail)) return [];
    const detail = event.detail;
    const skillId = detail["skillId"];
    if (typeof skillId !== "string") return [];
    const field: unknown = detail["field"] ?? "enabled";
    const scope = isRecord(detail["scope"]) ? detail["scope"] : null;
    const mode = scope?.["mode"];
    const scopeMode: SkillScope["mode"] | null =
      mode === "all_bots" || mode === "bots" ? mode : null;
    const botIds = Array.isArray(scope?.["botIds"])
      ? (scope["botIds"] as unknown[]).filter((id): id is string => typeof id === "string")
      : [];
    const view = {
      seq: event.seq,
      at: event.at,
      skillId,
      label: labelOf(skillId),
      enabled: typeof detail["enabled"] === "boolean" ? detail["enabled"] : null,
      scopeMode,
      scopeBotIds: botIds,
      invocation: isInvocation(detail["invocation"]) ? detail["invocation"] : null,
      locked: typeof detail["locked"] === "boolean" ? detail["locked"] : null,
      actor: detail["actor"] === "system" ? ("system" as const) : ("owner" as const),
      reason: isAutoDisableReason(detail["reason"]) ? detail["reason"] : null,
      botId: typeof detail["botId"] === "string" ? detail["botId"] : null,
    };
    if (field === "enabled" && view.enabled !== null) return [{ ...view, field }];
    if (field === "scope" && view.scopeMode !== null) return [{ ...view, field }];
    if (field === "invocation" && view.invocation !== null) return [{ ...view, field }];
    if (field === "locked" && view.locked !== null) return [{ ...view, field }];
    if (field === "catalog_description") return [{ ...view, field }];
    return [];
  });
}
