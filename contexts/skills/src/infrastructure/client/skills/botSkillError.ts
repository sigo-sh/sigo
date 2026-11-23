import type { SkillScanFinding } from "../../../domain/skills/content/skillScan";
import type { SkillRevocationPreview } from "../../../domain/skills/skillLineage";
import type {
  SkillDetail,
  SkillQuotaExceeded,
  SkillWriteError,
} from "../../../domain/skills/skillProtocol";
import type { SkillDraftIssue } from "../../../domain/skills/skillRules";
import type { SkillUploadIssue } from "../../../domain/skills/transfer/skillUpload";

// Skill 库端点的失败归一（SIGLA-2480）：错误体恒 `{ error: "UPPER_CODE" }`，401 单列（会话失效），壳按 `failure` 出文案。

/** 库状态写入的两个失败码（SIGLA-2486，§5.3）：目录描述不合规 / 不可信 skill 没有目录描述却要启用。 */
export const SKILL_STATE_FAILURES = [
  "invalid_catalog_description",
  "catalog_description_required",
  // 撤销 bot 自写（SIGLA-2489）：审批不是成功的自写 / 已撤销过（`skill_changed` 与写入同码）
  "approval_not_found",
  "already_undone",
  // 级联撤销（SIGLA-2491）：预览后库变了（带新预览）/ 某步写入被拒（整批回滚）
  "revocation_changed",
  "revocation_failed",
  // 官方条目（SIGLA-2494）：所有者 skill 占了这个 name / 已下线 / 没有这个官方 skill
  "name_in_use",
  "official_skill_retired",
  "official_skill_not_found",
] as const;

export type BotSkillFailure =
  | SkillWriteError
  | (typeof SKILL_STATE_FAILURES)[number]
  | "validation_error"
  | "session_invalid"
  | "unknown";

export class BotSkillError extends Error {
  readonly failure: BotSkillFailure;
  /** `invalid_draft` 时服务端给的逐字段问题。 */
  readonly issues: readonly SkillDraftIssue[];
  /** `skill_changed` 时服务端的当前版本。 */
  readonly currentVersion: number | null;
  /** `skill_changed` 时服务端当前版本的全部内容（壳出字段 diff、在新版本上重做）。 */
  readonly current: SkillDetail | null;
  /** `skill_quota_exceeded` 时的哪项 / 上限 / 现用 / 本次需要。 */
  readonly quota: SkillQuotaExceeded | null;
  /** `skill_scan_rejected` 时逐处的拒收档命中（字段 / 文件 + 行号）。 */
  readonly findings: readonly SkillScanFinding[];
  /** `invalid_import` 时的整份硬拒原因。 */
  readonly importIssue: SkillUploadIssue | null;
  /** 导入新建撞名（`name_taken`）时服务端给的建议名。 */
  readonly suggestedName: string | null;
  /** `revocation_changed` 时服务端重解出的新预览（壳换上它让所有者重看）。 */
  readonly revocationPreview: SkillRevocationPreview | null;

  constructor(
    failure: BotSkillFailure,
    detail: {
      readonly issues?: readonly SkillDraftIssue[];
      readonly currentVersion?: number;
      readonly current?: SkillDetail;
      readonly quota?: SkillQuotaExceeded;
      readonly findings?: readonly SkillScanFinding[];
      readonly importIssue?: SkillUploadIssue;
      readonly suggestedName?: string;
      readonly revocationPreview?: SkillRevocationPreview;
    } = {},
  ) {
    super(`Bot skill request failed: ${failure}`);
    this.name = "BotSkillError";
    this.failure = failure;
    this.issues = detail.issues ?? [];
    this.currentVersion = detail.currentVersion ?? null;
    this.current = detail.current ?? null;
    this.quota = detail.quota ?? null;
    this.findings = detail.findings ?? [];
    this.importIssue = detail.importIssue ?? null;
    this.suggestedName = detail.suggestedName ?? null;
    this.revocationPreview = detail.revocationPreview ?? null;
  }
}
