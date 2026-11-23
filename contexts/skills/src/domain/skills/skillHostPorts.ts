import type { LoadedSkillVersion, RunSource, TaintSource } from "@sigla/agent-tooling";

// skills 要问宿主（核心 bot）的事实，全部声明成本 context 的端口（ADR-0327 规则一）：`@sigla/bot` 的所有者库由组合根 `apps/bot` 实现并注入，
// 本包不 import bot。端口都是同步的：宿主与 skills 住同一个所有者 DO 的存储，同事务内读写。

/** 所有者级审计的 stage（宿主的审计事件表按这个词表落；skills 只写这三种）。 */
export type SkillAuditStage = "skill_state_changed" | "skill_deleted" | "skill_revoked";

/** 一条所有者级审计事件里 skills 读的字段（核心的 `AuditEvent` 结构化满足）。 */
export interface SkillAuditEventFacts {
  readonly seq: number;
  readonly at: string;
  readonly stage: string;
  readonly detail: Readonly<Record<string, unknown>>;
}

/** 宿主侧事实：Bot 名单、审计落点、Run 的已加载 skill。 */
export interface SkillHostPort {
  /** 这些 bot id 是否都还在（可见范围只能指向本所有者的 bot）。 */
  botsExist(botIds: readonly string[]): boolean;
  /** 追加一条所有者级审计事件（`bot_id` / `approval_id` 恒为空；与调用方同事务）。 */
  recordAudit(stage: SkillAuditStage, detail: unknown, at: string): void;
  /**
   * 该 bot 的 Run 加载过的 skill（按 skill 去重，`lastAt` = 该 skill 最近一次加载所在 Run 的开始时刻）：压缩前置块按它取名（ADR-0307 §4.3）；
   * 已删的 skill 由 skills 自己滤掉、排序与截断也在 skills。
   */
  recentlyLoadedSkills(
    botId: string,
  ): readonly { readonly skillId: string; readonly lastAt: string }[];
  /** 写那个版本的线程还在吗：该 bot 还在、且 `threadId` 是它现在的线程（没记线程 id 的按 bot 在不在判）。 */
  conversationAlive(botId: string, threadId: string | null): boolean;
}

/** 审批的事实（核心的 `Approval` 结构化满足）：skills 只读这几项。 */
export interface SkillApprovalFacts {
  readonly id: string;
  readonly status: string;
  readonly intent: unknown;
  readonly result: unknown;
  readonly taintSources: readonly TaintSource[];
}

/** Run 的事实（核心的 `Run` 结构化满足）：bot 自写准入要看的几项。 */
export interface SkillRunFacts {
  readonly runId: string;
  readonly source: RunSource;
  /** 本 Run 在自定义端点上（端点 Run 算污染 Run，ADR-0241 §5）。 */
  readonly customContext: boolean;
  readonly loadedSkills: readonly LoadedSkillVersion[];
}

/** bot 自写的 Run 内频率：本 Run 某 tool 成功（没带错误码）的调用次数。 */
export interface SkillRunReadPort {
  countSuccessfulToolCalls(runId: string, tool: string): number;
}

/** 本 Run 已出的审批（判「同名被拒过」与「每 Run 至多一次提议」）。 */
export interface SkillApprovalReadPort {
  listBySourceRun(botId: string, runId: string, action: string): readonly SkillApprovalFacts[];
}
