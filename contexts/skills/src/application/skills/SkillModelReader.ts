import {
  mergeTaintSources,
  NO_TRAINING_WITHHELD_TEXT,
  type LoadedSkillVersion,
  type TaintSource,
} from "@sigla/agent-tooling";

import { taintHasNoTrainingContent } from "../../domain/skills/content/skillNoTraining";
import { scanSkillContent, skillScanTargets } from "../../domain/skills/content/skillScan";
import { officialSkillVersion } from "../../domain/skills/official/officialSkills";
import type { SkillVersionContent } from "../../domain/skills/skillProtocol";
import { searchSkillCatalog } from "../../domain/skills/skillSearch";
import {
  loadedSkillMeta,
  skillLoadTaint,
  wrapUntrustedSkillText,
  type LoadedSkillMeta,
} from "../../domain/skills/skillTrust";
import type { SkillMentionContent } from "../../domain/skills/usage/skillMention";
import {
  fitReadSkillContent,
  READ_SKILL_TRUNCATED_NOTE,
  readSkillError,
  ReadSkillInputSchema,
} from "../../domain/tools/readSkillTool";
import type {
  SkillModelView,
  SkillRepository,
} from "../../infrastructure/sqlite/repositories/skills/SkillRepository";
import type { SkillReadOutcome, SkillServiceDeps } from "./skillServiceTypes";

// 模型侧的读（ADR-0307 §4 / §5）：`read_skill`（目录口径）与点名。各读通道共用同一份投影策略
// （{@link SkillModelReader.projectForModel}）与同一份加载元数据（{@link loadedSkillMeta}）；加载时用现行规则集再扫一次。

type ReadOptions = { readonly noTrainingModel: boolean };

/** 已加载版本的投影输入：信任 + 该版本的污染来源（判不可训练占位）。 */
type ProjectedVersion = Pick<LoadedSkillVersion, "trust"> & {
  readonly taintSources: readonly TaintSource[];
};

const notFound = (): SkillReadOutcome => ({
  ok: false,
  output: readSkillError("skill_not_found"),
});
const unavailable = (): SkillReadOutcome => ({
  ok: false,
  output: readSkillError("skill_unavailable"),
});
const referenceNotFound = (): SkillReadOutcome => ({
  ok: false,
  output: readSkillError("skill_reference_not_found"),
});

export class SkillModelReader {
  private readonly deps: SkillServiceDeps;

  constructor(deps: SkillServiceDeps) {
    this.deps = deps;
  }

  private get skills(): SkillRepository {
    return this.deps.skills();
  }

  /**
   * `read_skill`（ADR-0307 §4.2）：`query` 在本 bot 的目录口径（启用、可被模型调用、可见、需要的连接满足）里做 BM25；`name` 读正文；
   * `name` + `path` 读参考文件。读不到（含被门控掉的）一律按「找不到」答，入参不合规同样。
   * `noTrainingModel` = 这次模型调用的候选都是不训练的模型；不是时，污染来源含 `no_training` connector 的版本正文换 ADR-0299 §5 占位
   *（§7.6 不变量 2，SIGLA-2490）——照样算加载（污染照记）。
   */
  read(input: unknown, botId: string, options: ReadOptions): SkillReadOutcome {
    const parsed = ReadSkillInputSchema.safeParse(input);
    if (!parsed.success) return notFound();
    const { name, path, query } = parsed.data;
    const view = this.viewOf(botId);
    if (query !== undefined) {
      const skills = searchSkillCatalog(this.skills.catalog(view), query);
      return { ok: true, output: { skills }, loaded: null };
    }
    if (name === undefined) return notFound();
    if (path !== undefined) return this.readReference(name, path, view, options);
    const found = this.skills.readForModel(name, view);
    if (found === null) return notFound();
    if (!this.passesLoadScan(found.skillId, found.version, found.trust)) return unavailable();
    const { trust: _trust, origin: _origin, taintSources: _taint, ...output } = found;
    const body = this.projectForModel(found, found.body, options);
    return { ok: true, output: { ...output, body: body.text }, ...loadedSkillMeta(found) };
  }

  /**
   * 解析一条消息的点名（ADR-0307 §4.4）：每个 id 都得是本 bot 可点名的（启用、可见、需要的连接满足，含仅点名的），否则整组 null；
   * 成功即钉住此刻的当前版本。
   */
  resolveMentions(skillIds: readonly string[], botId: string): LoadedSkillVersion[] | null {
    const view = this.viewOf(botId);
    const resolved: LoadedSkillVersion[] = [];
    for (const skillId of skillIds) {
      const loaded = this.skills.mentionable(skillId, view);
      if (loaded === null) return null;
      resolved.push(loaded);
    }
    return resolved;
  }

  /** 点名的钉住版本进 Run 的已加载 skill 版本集合：版本已不存在的略过。 */
  mentionLoaded(refs: readonly { skillId: string; version: number }[]): LoadedSkillVersion[] {
    return refs.flatMap((ref) => {
      const loaded = this.skills.loadedVersion(ref.skillId, ref.version);
      return loaded === null ? [] : [loadedSkillMeta(loaded).loaded];
    });
  }

  /**
   * 投影里还挂着的点名带来的污染（加载即污染，§5.1）：每条钉住的不可信版本 → `skill` + 该版本的污染来源。历史消息上的点名同样算（正文每次
   * 投影都挂回去，留在上下文里就一直污染）；版本已不存在（渲染 `[skill removed]`）的不算。
   */
  mentionTaint(refs: readonly { skillId: string; version: number }[]): TaintSource[] {
    return mergeTaintSources(
      ...refs.map((ref) => {
        const loaded = this.skills.loadedVersion(ref.skillId, ref.version);
        return loaded === null ? [] : skillLoadTaint(ref.skillId, ref.version, loaded.taintSources);
      }),
    );
  }

  /**
   * 点名的钉住版本内容（投影用）：取不到 → null（渲染 `[skill removed]`）；加载时扫描命中拒收档 → `unavailable`（渲染 `[skill unavailable]`，
   * 自动停用并通知）。不可信版本由投影按消息 id 作 nonce 包装（这里不包）。
   */
  mentionContent(skillId: string, version: number, options: ReadOptions): SkillMentionContent {
    const content = this.skills.versionContent(skillId, version);
    if (content === null) return null;
    const loaded = this.skills.loadedVersion(skillId, version);
    const trusted = loaded?.trust !== "untrusted";
    if (!this.passesLoadScan(skillId, version, trusted ? "trusted" : "untrusted", content)) {
      return "unavailable";
    }
    // §7.6 不变量 2：不可训练内容只给不训练的模型（SIGLA-2490）
    const withheld =
      !options.noTrainingModel && taintHasNoTrainingContent(loaded?.taintSources ?? []);
    return {
      name: content.name,
      version: content.version,
      body: withheld ? NO_TRAINING_WITHHELD_TEXT : content.body,
      trusted,
    };
  }

  /**
   * 加载时再扫一次（§5.5，现行规则集，规则集升级不用回填）：命中按该版本信任生效的拒收档 → 不加载、自动停用（只停当前启用着的）、通知所有者。
   */
  private passesLoadScan(
    skillId: string,
    version: number,
    trust: "trusted" | "untrusted",
    content: SkillVersionContent | null = this.skills.versionContent(skillId, version),
  ): boolean {
    if (content === null) return true;
    const scan = scanSkillContent(
      skillScanTargets({
        name: content.name,
        title: content.title ?? "",
        description: content.description,
        body: content.body,
        references: content.references,
        requiredConnections: [],
      }),
      { trusted: trust === "trusted" },
    );
    if (scan.verdict !== "rejected") return true;
    if (this.skills.autoDisable(skillId, "scan_rejected")) {
      this.deps.notifyAutoDisabled?.(skillId, "scan_rejected");
    }
    return false;
  }

  /**
   * 一段要进模型的 skill 文字的投影（§5.4 / §7.6 不变量 2）：不训练模型以外、版本带不可训练来源 → ADR-0299 §5 占位（`withheld`）；不可信版本 →
   * nonce 包装；可信原样。
   */
  private projectForModel(
    version: ProjectedVersion,
    text: string,
    options: ReadOptions,
  ): { readonly text: string; readonly withheld: boolean } {
    if (!options.noTrainingModel && taintHasNoTrainingContent(version.taintSources)) {
      return { text: NO_TRAINING_WITHHELD_TEXT, withheld: true };
    }
    return {
      text: version.trust === "trusted" ? text : wrapUntrustedSkillText(text, this.nonce()),
      withheld: false,
    };
  }

  /** 参考文件的读结果：按单次上限截断（占位时不标截断）后投影。 */
  private referenceOutcome(
    head: { readonly skillId: string; readonly name: string; readonly version: number },
    path: string,
    content: string,
    version: ProjectedVersion,
    meta: LoadedSkillMeta,
    options: ReadOptions,
  ): SkillReadOutcome {
    const fitted = fitReadSkillContent(content);
    const projected = this.projectForModel(version, fitted.content, options);
    return {
      ok: true,
      output: {
        ...head,
        path,
        content: projected.text,
        ...(fitted.truncated && !projected.withheld
          ? { truncated: READ_SKILL_TRUNCATED_NOTE }
          : {}),
      },
      ...meta,
    };
  }

  private readReference(
    name: string,
    path: string,
    view: SkillModelView,
    options: ReadOptions,
  ): SkillReadOutcome {
    const found = this.skills.readReferenceForModel(name, path, view);
    if (found === "skill_not_found") return notFound();
    if (found === "reference_not_found") return referenceNotFound();
    if (!this.passesLoadScan(found.skillId, found.version, found.trust)) return unavailable();
    const head = { skillId: found.skillId, name: found.name, version: found.version };
    return this.referenceOutcome(
      head,
      found.path,
      found.content,
      found,
      loadedSkillMeta(found),
      options,
    );
  }

  private viewOf(botId: string): SkillModelView {
    return { botId, grants: this.deps.grants(botId) };
  }

  private nonce(): string {
    return this.deps.nonce?.() ?? crypto.randomUUID();
  }
}
