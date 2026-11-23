import type { ConnectorGrants, LoadedSkillVersion, TaintSource } from "@sigla/agent-tooling";

import type { SkillScanFinding } from "../../domain/skills/content/skillScan";
import type { SkillAutoDisableReason } from "../../domain/skills/skillAudit";
import type {
  SkillApprovalReadPort,
  SkillAuditEventFacts,
  SkillRunReadPort,
} from "../../domain/skills/skillHostPorts";
import type {
  SkillDetail,
  SkillStateError,
  SkillVersionContent,
} from "../../domain/skills/skillProtocol";
import type { SkillDraftIssue } from "../../domain/skills/skillRules";
import type { SkillUploadIssue } from "../../domain/skills/transfer/skillUpload";
import type { SkillWriteReasonCode } from "../../domain/skills/usage/skillBotWrite";
import type {
  SkillBotWriteRejection,
  SkillWriteOutcome,
} from "../../domain/skills/usage/skillWriteProtocol";
import type {
  ReadSkillErrorResult,
  ReadSkillQueryResult,
  ReadSkillReferenceResult,
  ReadSkillResult,
} from "../../domain/tools/readSkillTool";
import type { SkillWriteIntent } from "../../domain/tools/saveSkillTool";
import type {
  SkillRepository,
  SkillWriteRejection,
} from "../../infrastructure/sqlite/repositories/skills/SkillRepository";

// Skill 库用例的公开类型与依赖（ADR-0307）：SkillService 与它的协作者（写入管线 / bot 自写 / 模型侧的读）共用。

export type SkillSaveResult =
  | { readonly ok: true; readonly skill: SkillDetail; readonly versionCreated: boolean }
  | {
      readonly ok: false;
      readonly error: "invalid_draft";
      readonly issues: readonly SkillDraftIssue[];
    }
  /** 扫描命中拒收档（§5.5）：逐处指出（字段 / 文件 + 行号），不带命中原文。 */
  | {
      readonly ok: false;
      readonly error: "skill_scan_rejected";
      readonly findings: readonly SkillScanFinding[];
    }
  /**
   * 导入整份硬拒（无 frontmatter、frontmatter 超 4 KB 或解析失败、非 UTF-8、超大；上传另有压缩包安全拒收与找不到 SKILL.md）。
   */
  | { readonly ok: false; readonly error: "invalid_import"; readonly issue: SkillUploadIssue }
  /** 导入新建撞名：带建议名（`-2`…），壳让所有者改名或改成覆盖同名。 */
  | { readonly ok: false; readonly error: "name_taken"; readonly suggestedName: string }
  | SkillWriteRejection;

export type SkillStateResult = SkillDetail | SkillStateError;

export type SkillReadOutcome =
  | {
      readonly ok: true;
      readonly output: ReadSkillResult | ReadSkillReferenceResult;
      readonly loaded: LoadedSkillVersion;
      /** 加载即污染（§5.1）：不可信版本 → `skill` + 该版本的污染来源；可信 → 空。 */
      readonly taint: readonly TaintSource[];
    }
  /** `query`：只回目录项，不算加载任何 skill。 */
  | { readonly ok: true; readonly output: ReadSkillQueryResult; readonly loaded: null }
  | { readonly ok: false; readonly output: ReadSkillErrorResult };

/** `save_skill` 入参 → 审批意图被拒（什么都没建）。 */
export interface SkillBotWriteIntentRejection {
  readonly ok: false;
  readonly error: SkillBotWriteRejection;
  /** `name_taken`：已有那份的 id。 */
  readonly skillId: string | null;
}

/**
 * `save_skill` 的准入与判定（ADR-0307 §8）：`not_allowed` = 不是聊天 Run（tool 本不挂，臆造调用按 tool 错误拒）；`rejected` = 判定前就拒、
 * 不建审批；`auto` = 当场写（照样建一张 `policy` 放行的审批）；`approval` = 进确认卡。
 */
export type SkillBotWriteAdmission =
  | { readonly kind: "not_allowed" }
  | {
      readonly kind: "rejected";
      readonly error: SkillBotWriteRejection;
      readonly skillId: string | null;
    }
  | { readonly kind: "auto"; readonly intent: SkillWriteIntent }
  | {
      readonly kind: "approval";
      readonly intent: SkillWriteIntent;
      readonly reasonCodes: readonly SkillWriteReasonCode[];
    };

/** 撤销 bot 自写（回执上的 Undo）失败：审批不是成功的自写 / 已撤销过 / 写的那一版已不是当前版本（或 skill 已删）。 */
export type SkillUndoError = "approval_not_found" | "already_undone" | "skill_changed";

export type SkillUndoResult =
  | {
      readonly ok: true;
      readonly result: SkillWriteOutcome;
      /** 撤销的是 bot 新建的（v1）：已硬删，调用方接着清线程副本。 */
      readonly deleted: boolean;
    }
  | { readonly ok: false; readonly error: SkillUndoError };

/** 钉住版本的只读视图（点名 chip 点开；History 的 View / Compare）。 */
export type SkillPinnedVersion = SkillVersionContent;

export interface SkillServiceDeps {
  readonly skills: () => SkillRepository;
  /** 该 bot 此刻的 connector 级授予（断开的连接不算；不看发布闸与模型——门控只认授予，ADR-0307 §6.1）。 */
  readonly grants: (botId: string) => ConnectorGrants;
  /** 官方目录里的 connector 吗（需要的连接只取官方目录标识，自加 MCP 不可声明）。 */
  readonly isOfficialConnector: (connectorId: string) => boolean;
  /** 所有者级 `skill_state_changed` 审计，新的在前（最近活动）。 */
  readonly stateEvents: (limit: number) => readonly SkillAuditEventFacts[];
  /**
   * 平台自动停用了一份 skill（加载时扫描命中拒收档 / §7.6 不变量 1）：通知所有者。fire-and-forget，失败不影响本次读写。缺省不通知（测试）。
   */
  readonly notifyAutoDisabled?: (
    skillId: string,
    reason: Exclude<SkillAutoDisableReason, "bot_deleted">,
  ) => void;
  /** 加载时包装不可信正文的 nonce（每次调用随机）；缺省 `crypto.randomUUID`，测试注入定值。 */
  readonly nonce?: () => string;
  /** 时钟（bot 自写的滚动 24 h 窗口按它算）；缺省系统时钟，测试注入定值。 */
  readonly now?: () => Date;
  /**
   * bot 自写的 Run 内频率（ADR-0307 §8）：本 Run 成功的 `save_skill` 次数、本 Run 已出的 skill 写卡（判「同名被拒过」与「每 Run 至多一次提议」）。
   * 只给挂 `save_skill` 的所有者 DO；缺省时 {@link SkillService.admitBotWrite} 不可用。
   */
  readonly runs?: () => SkillRunReadPort;
  readonly approvals?: () => SkillApprovalReadPort;
}
