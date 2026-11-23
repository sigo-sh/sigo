import type { LoadedSkillVersion, TaintSource } from "@sigla/agent-tooling";

import { sha256Hex } from "../../domain/skills/content/skillContent";
import { scanSkillDraft, skillScanRejections } from "../../domain/skills/content/skillScan";
import {
  isOfficialSkillName,
  officialCopyName,
  officialSkill,
  officialSkillEntryId,
  officialSkillLatest,
  officialSkillVersion,
} from "../../domain/skills/official/officialSkills";
import { skillActivityOf, type SkillActivityView } from "../../domain/skills/skillAudit";
import type { SkillCatalogEntry } from "../../domain/skills/skillCatalog";
import type { SkillApprovalFacts } from "../../domain/skills/skillHostPorts";
import type {
  SkillRevocationPreview,
  SkillRevocationRoot,
  SkillRevocationStep,
} from "../../domain/skills/skillLineage";
import {
  normalizeCatalogDescription,
  type OfficialSkillContentView,
  type OfficialSkillCopyRequest,
  type OfficialSkillEntry,
  type OfficialSkillStateRequest,
  type OfficialSkillWriteError,
  type SkillAutoDisabled,
  type SkillCreateRequest,
  type SkillDetail,
  type SkillHardDeleted,
  type SkillImportRequest,
  type SkillLibrarySnapshot,
  type SkillRestoreRequest,
  type SkillStateRequest,
  type SkillUpdateRequest,
  type SkillVersionSummary,
} from "../../domain/skills/skillProtocol";
import type { SkillDraft } from "../../domain/skills/skillRules";
import { skillImportTaintSource } from "../../domain/skills/skillTaintSource";
import {
  exportSkill,
  exportSkillLibrary,
  type SkillExportFile,
} from "../../domain/skills/transfer/skillExport";
import { suggestSkillName } from "../../domain/skills/transfer/skillImport";
import type { SkillMentionContent } from "../../domain/skills/usage/skillMention";
import type { SkillWriteOutcome } from "../../domain/skills/usage/skillWriteProtocol";
import type {
  SkillBotActor,
  SkillRepository,
} from "../../infrastructure/sqlite/repositories/skills/SkillRepository";
import { SkillBotWrites, type SkillBotWriteRun } from "./SkillBotWrites";
import { exportDraftOf, SkillDraftWriter } from "./SkillDraftWriter";
import { importSourceOf } from "./skillImportSource";
import { SkillModelReader } from "./SkillModelReader";
import type {
  SkillBotWriteAdmission,
  SkillPinnedVersion,
  SkillReadOutcome,
  SkillSaveResult,
  SkillServiceDeps,
  SkillStateResult,
  SkillUndoResult,
} from "./skillServiceTypes";

export type {
  SkillBotWriteAdmission,
  SkillBotWriteIntentRejection,
  SkillPinnedVersion,
  SkillReadOutcome,
  SkillSaveResult,
  SkillServiceDeps,
  SkillStateResult,
  SkillUndoError,
  SkillUndoResult,
} from "./skillServiceTypes";
export type { SkillBotWriteRun } from "./SkillBotWrites";

// Skill 库用例（ADR-0307 §2 / §3 / §4.2 / §5 / §6.1 / §8）：编辑器与导入的写入走「解析 / 校验（与两壳同一份纯函数）→ 需要的连接只认官方目录 →
// 确定性扫描（拒收档挡写）→ 事务外算 hash → 单一写入口」（{@link SkillDraftWriter}）；bot 自写的准入、判定与执行在 {@link SkillBotWrites}；
// 目录 / `read_skill` / 点名 / Routine 引用在 {@link SkillModelReader}。本类是 Worker 壳唯一的入口，库的 CRUD 直接在这里。

/** 库页最近活动至多几条。 */
export const SKILL_ACTIVITY_LIMIT = 50;

/** 复制为我的标题：壳给的译文去首尾空白、截到 60 码点；空则用英文标题。 */
const COPY_TITLE_MAX_CHARS = 60;

export class SkillService {
  private readonly deps: SkillServiceDeps;
  private readonly writer: SkillDraftWriter;
  private readonly botWrites: SkillBotWrites;
  private readonly reader: SkillModelReader;

  constructor(deps: SkillServiceDeps) {
    this.deps = deps;
    this.writer = new SkillDraftWriter(deps);
    this.botWrites = new SkillBotWrites(deps, this.writer);
    this.reader = new SkillModelReader(deps);
  }

  private get skills(): SkillRepository {
    return this.deps.skills();
  }

  snapshot(): SkillLibrarySnapshot {
    return {
      skills: this.skills.list(),
      official: this.skills.officialEntries(),
      officialCatalog: this.skills.officialCatalog(),
      usage: this.skills.usage(),
      botWritesEnabled: this.skills.botWritesEnabled(),
    };
  }

  /** 所有者级开关「允许 bot 写 skill」（§8）：关掉即不挂 `save_skill`。 */
  botWritesEnabled(): boolean {
    return this.skills.botWritesEnabled();
  }

  setBotWritesEnabled(enabled: boolean): SkillLibrarySnapshot {
    this.skills.setBotWritesEnabled(enabled);
    return this.snapshot();
  }

  // —— bot 自写（SkillBotWrites）

  admitBotWrite(
    input: unknown,
    context: {
      readonly botId: string;
      readonly run: SkillBotWriteRun | null;
      readonly tainted: boolean;
    },
  ): SkillBotWriteAdmission {
    return this.botWrites.admitBotWrite(input, context);
  }

  applyBotWrite(
    approval: SkillApprovalFacts,
    context: {
      readonly actor: SkillBotActor;
      readonly derivedFrom: readonly LoadedSkillVersion[];
      readonly catalogDescription?: string;
    },
  ): Promise<SkillWriteOutcome> {
    return this.botWrites.applyBotWrite(approval, context);
  }

  undoBotWrite(approval: SkillApprovalFacts, undoneAt: string): SkillUndoResult {
    return this.botWrites.undoBotWrite(approval, undoneAt);
  }

  // —— 库

  /** 目录（ADR-0307 §4.1）：Run 开始时由 harness 按 Run 所属 bot 快照。 */
  catalog(botId: string): SkillCatalogEntry[] {
    return this.skills.catalog({ botId, grants: this.deps.grants(botId) });
  }

  get(skillId: string): SkillDetail | null {
    return this.skills.get(skillId);
  }

  create(request: SkillCreateRequest): Promise<SkillSaveResult> {
    const { changeNote, ...draft } = request;
    return this.writer.saveOwnerEdit(draft, changeNote);
  }

  update(skillId: string, request: SkillUpdateRequest): Promise<SkillSaveResult> {
    const { baseVersion, changeNote, ...draft } = request;
    return this.writer.saveOwnerEdit(draft, changeNote, { skillId, baseVersion });
  }

  /** 恢复到仍有内容的旧版本（§7.3）；壳按 `skillUndoTarget` 判 undo 可不可用。 */
  restore(skillId: string, request: SkillRestoreRequest): SkillSaveResult {
    return this.writer.restore(skillId, request);
  }

  /**
   * 导入（§2）：粘贴（SIGLA-2486）或上传 `.md` / `.zip` / `.skill`（SIGLA-2487）→ 与两壳同一份纯函数解析（压缩包安全读取在其中）→ 改名 →
   * 字段校验 → 需要的连接只认官方目录 → 按不可信扫描（拒收档整份拒）→ 落库 `origin = import`、污染来源 `skill_import`（「paste」+ 原文
   * SHA-256，或原文件名 + 包的 SHA-256）。新建一律停用；覆盖同名生成新版本（谱系并入父版本），启用着且没有目录描述的同一事务停用（§7.6）。
   * 新建撞名 → `name_taken` + 建议名。白名单外的文件不入库（预览里已列「已丢弃」）。
   */
  async importSkill(request: SkillImportRequest): Promise<SkillSaveResult> {
    const source = await importSourceOf(request);
    if (!source.ok) return { ok: false, error: "invalid_import", issue: source.issue };
    const raw: SkillDraft = {
      ...source.parsed.draft,
      ...(request.name === undefined ? {} : { name: request.name }),
    };
    const checked = this.writer.checkedDraft(raw);
    if (!checked.ok) return checked.result;
    const { draft } = checked;
    const scan = scanSkillDraft(draft, { trusted: false });
    if (scan.verdict === "rejected") {
      return { ok: false, error: "skill_scan_rejected", findings: skillScanRejections(scan) };
    }
    if (request.overwrite === undefined) {
      const isTaken = this.nameTakenCheck();
      if (isTaken(draft.name)) {
        return {
          ok: false,
          error: "name_taken",
          suggestedName: suggestSkillName(draft.name, isTaken),
        };
      }
    }
    return this.writer.write(draft, {
      ...(request.overwrite === undefined ? {} : request.overwrite),
      origin: "import",
      writtenTaint: [skillImportTaintSource(source.label, source.sha256)],
      scan,
      changeNote: null,
    });
  }

  /**
   * 单个导出（§2，SIGLA-2487）：当前版本，有参考资料出 `<name>.zip`，否则 `SKILL.md`；只写版本内容，库状态不进文件，不可信照常导出。
   * 不存在（含官方引用条目）→ null。
   */
  exportOne(skillId: string, at: Date): SkillExportFile | null {
    const skill = this.skills.get(skillId);
    return skill === null ? null : exportSkill(exportDraftOf(skill), at);
  }

  /** 全部导出（§2）：所有者 skill 的当前版本，每个一个文件夹（官方引用条目不导出）。 */
  exportAll(at: Date): SkillExportFile {
    const drafts = this.skills.list().flatMap((summary) => {
      const skill = this.skills.get(summary.skillId);
      return skill === null ? [] : [exportDraftOf(skill)];
    });
    return exportSkillLibrary(drafts, at);
  }

  /** History tab：全部版本元数据，新的在前；skill 不存在 → null。 */
  versions(skillId: string): SkillVersionSummary[] | null {
    return this.skills.versions(skillId);
  }

  /**
   * 库状态（启停 / 可见范围 / 调用方式 / 目录描述，不出版本）：变了的项各写一条审计（目录描述只记 SHA-256）。不可信 skill 没有所有者亲写的
   * 目录描述不能启用（§5.3）。
   */
  async setState(skillId: string, patch: SkillStateRequest): Promise<SkillStateResult> {
    const { catalogDescription, ...rest } = patch;
    if (catalogDescription === undefined) return this.skills.setState(skillId, rest);
    if (catalogDescription === null) {
      return this.skills.setState(skillId, {
        ...rest,
        catalogDescription: null,
        catalogDescriptionSha256: null,
      });
    }
    const normalized = normalizeCatalogDescription(catalogDescription);
    if (normalized === null) return "invalid_catalog_description";
    return this.skills.setState(skillId, {
      ...rest,
      catalogDescription: normalized,
      catalogDescriptionSha256: await sha256Hex(normalized),
    });
  }

  /**
   * 硬删（§3.3）：库表与审计一个事务落地；线程里的副本由 Worker 侧按待清索引接着换占位。配额不挡删除。不存在 → null。
   */
  hardDelete(
    skillId: string,
    options: { readonly cascade?: boolean } = {},
  ): SkillHardDeleted | null | "revocation_failed" {
    return this.skills.hardDelete(skillId, options);
  }

  /** 官方目录添加（ADR-0307 §10，SIGLA-2494）：启用、全部 bot；已在库里幂等。 */
  addOfficial(key: string): OfficialSkillEntry | OfficialSkillWriteError {
    return this.skills.addOfficial(key);
  }

  /** 官方条目的启停 / 可见范围 / 调用方式。 */
  setOfficialState(
    key: string,
    patch: OfficialSkillStateRequest,
  ): OfficialSkillEntry | OfficialSkillWriteError {
    return this.skills.setOfficialState(key, patch);
  }

  /** 从库里移除官方条目（可从官方目录重新添加）。不在库里 → false。 */
  removeOfficial(key: string): boolean {
    return this.skills.removeOfficial(key);
  }

  /** 官方 skill 一版的只读内容（详情 Content tab）：缺省最新版；没有 → null。 */
  officialContent(key: string, version?: number): OfficialSkillContentView | null {
    const content =
      version === undefined ? officialSkillLatest(key) : officialSkillVersion(key, version);
    return content === null
      ? null
      : {
          key: content.key,
          version: content.version,
          description: content.description,
          body: content.body,
          references: content.references,
        };
  }

  /**
   * 复制为我的（§10）：官方最新版（下线前已发布的也行）复制成所有者 skill——`origin = copy_official`、可信、启用、全部 bot，派生自记官方 key + 平台版本
   * （§7.1）；脱钩不再更新。默认 name `my-<key>`（占用递增 `-2`，避开官方 key）；标题 = 壳给的当前语言译文（空则英文标题，截到 60）。
   */
  async copyOfficial(
    key: string,
    request: OfficialSkillCopyRequest,
  ): Promise<SkillSaveResult | { readonly ok: false; readonly error: "official_skill_not_found" }> {
    const content = officialSkillLatest(key);
    const skill = officialSkill(key);
    if (content === null || skill === null) return { ok: false, error: "official_skill_not_found" };
    const checked = this.writer.checkedDraft({
      name: officialCopyName(key, this.nameTakenCheck()),
      title: copyTitleOf(request.title, skill.title),
      description: content.description,
      body: content.body,
      references: [...content.references],
      requiredConnections: [],
    });
    if (!checked.ok) return checked.result;
    const { draft } = checked;
    return this.writer.write(draft, {
      origin: "copy_official",
      derivedFrom: [
        {
          skillId: officialSkillEntryId(key),
          version: content.version,
          trust: "trusted",
          origin: "official",
        },
      ],
      writtenTaint: [],
      scan: scanSkillDraft(draft, { trusted: true }),
      changeNote: null,
    });
  }

  /**
   * 级联撤销预览（ADR-0307 §7.4，SIGLA-2491）：根 skill / 污染来源出发，各受影响 skill 回到哪版或停用。根 skill 不存在 → null。
   */
  previewRevocation(root: SkillRevocationRoot): SkillRevocationPreview | null {
    if (root.kind === "skill" && this.skills.get(root.skillId) === null) return null;
    return { root, steps: this.skills.previewRevocation(root) };
  }

  /**
   * 级联撤销落地（§7.4）：一个 DO 事务——重解与预览不同即拒（带新求解），否则根停用、后代回退或停用、写一条批次审计。回到不可信版本被
   * §7.6 不变量 1 停用的后代照常通知。根 skill 不存在 → null。
   */
  revoke(request: {
    readonly root: SkillRevocationRoot;
    readonly expected: readonly SkillRevocationStep[];
  }): ReturnType<SkillRepository["revoke"]> | null {
    if (request.root.kind === "skill" && this.skills.get(request.root.skillId) === null) {
      return null;
    }
    const outcome = this.skills.revoke(request.root, request.expected);
    if (outcome.ok) {
      for (const skillId of outcome.autoDisabled) {
        this.deps.notifyAutoDisabled?.(skillId, "untrusted_without_catalog_description");
      }
    }
    return outcome;
  }

  /** 删 bot 的可见范围联动（§3.3）：回被自动停用的 skill。删 bot 行之前同步调。 */
  removeBot(botId: string): SkillAutoDisabled[] {
    return this.skills.removeBotFromScopes(botId);
  }

  /** 库页最近活动（§7.5）：库状态变化，新的在前；skill 名按 id 现查。 */
  activity(): SkillActivityView[] {
    const events = this.deps.stateEvents(SKILL_ACTIVITY_LIMIT);
    const labels = this.skills.labels([
      ...new Set(
        events.flatMap((event) =>
          typeof event.detail["skillId"] === "string" ? [event.detail["skillId"]] : [],
        ),
      ),
    ]);
    return skillActivityOf(events, (skillId) => labels.get(skillId) ?? null);
  }

  /** 点名 chip 的只读视图（钉住版本，含标题）。 */
  pinnedVersion(skillId: string, version: number): SkillPinnedVersion | null {
    return this.skills.versionContent(skillId, version);
  }

  // —— 模型侧的读（SkillModelReader）

  read(
    input: unknown,
    botId: string,
    options: { readonly noTrainingModel: boolean },
  ): SkillReadOutcome {
    return this.reader.read(input, botId, options);
  }

  resolveMentions(skillIds: readonly string[], botId: string): LoadedSkillVersion[] | null {
    return this.reader.resolveMentions(skillIds, botId);
  }

  mentionLoaded(refs: readonly { skillId: string; version: number }[]): LoadedSkillVersion[] {
    return this.reader.mentionLoaded(refs);
  }

  mentionTaint(refs: readonly { skillId: string; version: number }[]): TaintSource[] {
    return this.reader.mentionTaint(refs);
  }

  mentionContent(
    skillId: string,
    version: number,
    options: { readonly noTrainingModel: boolean },
  ): SkillMentionContent {
    return this.reader.mentionContent(skillId, version, options);
  }

  /** 新建 / 复制避让的名字：所有者 skill 已占用（不分大小写）或官方 key（共用命名空间，§2 / §10）。 */
  private nameTakenCheck(): (name: string) => boolean {
    const taken = new Set(this.skills.list().map((skill) => skill.name.toLowerCase()));
    return (name) => taken.has(name.toLowerCase()) || isOfficialSkillName(name);
  }
}

function copyTitleOf(raw: string, fallback: string): string {
  const title = raw.replace(/\s+/g, " ").normalize("NFC").trim();
  return [...(title === "" ? fallback : title)].slice(0, COPY_TITLE_MAX_CHARS).join("");
}
