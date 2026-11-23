import type { LoadedSkillVersion, TaintSource } from "@sigla/agent-tooling";

import { sha256Hex, skillContentHashInput } from "../../domain/skills/content/skillContent";
import { scanSkillDraft, skillScanRejections } from "../../domain/skills/content/skillScan";
import type {
  SkillCreateRequest,
  SkillDetail,
  SkillRestoreRequest,
} from "../../domain/skills/skillProtocol";
import { validateSkillDraft, type SkillDraft } from "../../domain/skills/skillRules";
import type {
  SkillBotActor,
  SkillCatalogDescriptionWrite,
  SkillRepository,
} from "../../infrastructure/sqlite/repositories/skills/SkillRepository";
import type { SkillSaveResult, SkillServiceDeps } from "./skillServiceTypes";

// Skill 版本写入管线（ADR-0307 §2 / §3.1 / §5）：字段校验（与两壳同一份纯函数）→ 需要的连接只认官方目录 → 事务外算 hash → 单一写入口；回执里
// 触发了 §7.6 不变量 1 的通知所有者。编辑器、导入、复制、bot 自写、恢复共用。

export type SkillWriteOptions = {
  readonly skillId?: string;
  readonly baseVersion?: number;
  readonly origin: "owner_edit" | "import" | "bot_write" | "copy_official";
  readonly actor?: SkillBotActor;
  readonly derivedFrom?: readonly LoadedSkillVersion[];
  readonly writtenTaint: readonly TaintSource[];
  readonly scan: ReturnType<typeof scanSkillDraft>;
  readonly changeNote: string | null;
  readonly catalogDescription?: SkillCatalogDescriptionWrite;
};

export type CheckedDraft =
  | { readonly ok: true; readonly draft: SkillDraft }
  | { readonly ok: false; readonly result: SkillSaveResult };

export class SkillDraftWriter {
  private readonly deps: SkillServiceDeps;

  constructor(deps: SkillServiceDeps) {
    this.deps = deps;
  }

  private get skills(): SkillRepository {
    return this.deps.skills();
  }

  /** 字段校验 + 需要的连接只认官方目录（编辑器、导入、复制、bot 自写共用）。 */
  checkedDraft(raw: SkillDraft): CheckedDraft {
    const validation = validateSkillDraft(raw);
    if (!validation.ok) {
      return {
        ok: false,
        result: { ok: false, error: "invalid_draft", issues: validation.issues },
      };
    }
    const { draft } = validation;
    // 需要的连接只取官方目录 connector 标识（§2 / §6.1）：目录只在 Worker 侧有，形状由纯函数判过
    const unknown = draft.requiredConnections.filter(
      (item) => !this.deps.isOfficialConnector(item.connector),
    );
    if (unknown.length > 0) {
      return {
        ok: false,
        result: {
          ok: false,
          error: "invalid_draft",
          issues: unknown.map((item) => ({
            field: "requiredConnections",
            code: "unknown_connector",
            connector: item.connector,
          })),
        },
      };
    }
    return { ok: true, draft };
  }

  async write(draft: SkillDraft, options: SkillWriteOptions): Promise<SkillSaveResult> {
    const [contentHash, bodyHash, ...referenceHashes] = await Promise.all([
      sha256Hex(skillContentHashInput(draft)),
      sha256Hex(draft.body),
      ...draft.references.map((reference) => sha256Hex(reference.content)),
    ]);
    return this.settled(
      this.skills.writeVersion({
        ...options,
        draft,
        contentHash,
        bodyHash,
        referenceHashes: new Map(
          draft.references.map((reference, index) => [reference.path, referenceHashes[index]!]),
        ),
      }),
    );
  }

  /**
   * 编辑器保存：编辑器里的文字是所有者此刻亲口的指示（§5.1），本次写入不带污染；改的是不可信 skill 时新版本仍不可信（谱系），扫描按不可信档。
   * 命中拒收档拒写并逐处指出。
   */
  async saveOwnerEdit(
    raw: Omit<SkillCreateRequest, "changeNote">,
    changeNote: string | undefined,
    target?: { readonly skillId: string; readonly baseVersion: number },
  ): Promise<SkillSaveResult> {
    const existing = target === undefined ? null : this.skills.get(target.skillId);
    // 透传字段编辑器不改：没带就沿用当前版本的（SIGLA-2487），免得一次编辑把导入带来的 license / metadata 丢掉
    const checked = this.checkedDraft(
      raw.passthrough === undefined && existing !== null
        ? { ...raw, passthrough: existing.passthrough }
        : raw,
    );
    if (!checked.ok) return checked.result;
    const { draft } = checked;
    const scan = scanSkillDraft(draft, { trusted: existing?.trust !== "untrusted" });
    if (scan.verdict === "rejected") {
      return { ok: false, error: "skill_scan_rejected", findings: skillScanRejections(scan) };
    }
    return this.write(draft, {
      ...(target === undefined ? {} : target),
      origin: "owner_edit",
      writtenTaint: [],
      scan,
      changeNote: changeNoteOf(changeNote),
    });
  }

  /**
   * 恢复到仍有内容的旧版本（§7.3）；undo = 恢复到当前版本的父版本。恢复到不可信版本且没有目录描述时同一事务自动停用（§7.6 不变量 1）并通知。
   */
  restore(skillId: string, request: SkillRestoreRequest): SkillSaveResult {
    return this.settled(this.skills.restoreVersion({ skillId, ...request }));
  }

  /** 写入回执里触发了 §7.6 不变量 1 的：通知所有者；回执去掉内部标记。 */
  private settled(outcome: ReturnType<SkillRepository["writeVersion"]>): SkillSaveResult {
    if (!outcome.ok) return outcome;
    if (outcome.autoDisabled) {
      this.deps.notifyAutoDisabled?.(
        outcome.skill.skillId,
        "untrusted_without_catalog_description",
      );
    }
    return { ok: true, skill: outcome.skill, versionCreated: outcome.versionCreated };
  }
}

/** Change note 规范化：LF、NFC、去首尾空白；空 = 没写。 */
function changeNoteOf(raw: string | undefined): string | null {
  const note = raw?.replace(/\r\n?/g, "\n").normalize("NFC").trim() ?? "";
  return note === "" ? null : note;
}

/** 详情（当前版本）→ 版本内容（导出 / bot 自写的基版本）。 */
export function exportDraftOf(skill: SkillDetail): SkillDraft {
  return {
    name: skill.name,
    title: skill.title ?? "",
    description: skill.description,
    body: skill.body,
    references: skill.references,
    requiredConnections: skill.requiredConnections,
    passthrough: skill.passthrough,
  };
}
