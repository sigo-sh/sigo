import type {
  ConnectorGrants,
  LoadedSkillVersion,
  SkillOrigin,
  TaintSource,
} from "@sigla/agent-tooling";

import type { SkillScanResult } from "../../../../domain/skills/content/skillScan";
import type { SkillHostPort } from "../../../../domain/skills/skillHostPorts";
import type { SkillRevocationStepView } from "../../../../domain/skills/skillLineage";
import type {
  SkillDetail,
  SkillQuotaExceeded,
  SkillWriteError,
} from "../../../../domain/skills/skillProtocol";
import type { SkillDraft } from "../../../../domain/skills/skillRules";

// Skill 库 repository 的公开类型（ADR-0307 §3）：写入入参 / 回执、读结果、模型侧口径。

/** 线程副本索引的一行（ADR-0307 §3.1）：同一条消息同一 skill 同一种类只记一行。 */
export interface SkillThreadRef {
  readonly skillId: string;
  readonly botId: string;
  readonly messageId: string;
  readonly kind: "read" | "mention" | "preload";
}

/** 写入被拒（全部在同一个事务里判，什么都没写）。 */
export type SkillWriteRejection =
  | {
      readonly ok: false;
      readonly error: Exclude<
        SkillWriteError,
        | "invalid_draft"
        | "skill_changed"
        | "skill_quota_exceeded"
        | "invalid_scope"
        | "invalid_import"
        | "skill_scan_rejected"
      >;
    }
  /** `baseVersion` 过期：带服务端当前版本全部内容（壳据此出字段 diff，在新版本上重做）。 */
  | {
      readonly ok: false;
      readonly error: "skill_changed";
      readonly currentVersion: number;
      readonly current: SkillDetail;
    }
  | {
      readonly ok: false;
      readonly error: "skill_quota_exceeded";
      readonly quota: SkillQuotaExceeded;
    };

export type SkillWriteOutcome =
  | {
      readonly ok: true;
      readonly skill: SkillDetail;
      /** false = `contentHash` 与当前版本相同，没出新版本。 */
      readonly versionCreated: boolean;
      /**
       * 本次写入触发了 §7.6 不变量 1（新当前版本不可信且没有所有者亲写的目录描述）、把启用着的 skill 自动停用了：调用方据此通知所有者。
       */
      readonly autoDisabled: boolean;
    }
  | SkillWriteRejection;

/** 单一写入口的入参（ADR-0307 §3.1）：内容已规范化、hash 已在事务外算好（Web Crypto 是异步的）。 */
export interface SkillVersionWrite {
  /** 缺省 = 新建。 */
  readonly skillId?: string;
  /** 编辑必填（§7.1 并发）：不等于当前版本即拒。 */
  readonly baseVersion?: number;
  readonly draft: SkillDraft;
  readonly contentHash: string;
  /** 正文（规范化文本）的 SHA-256：blob 按它去重。 */
  readonly bodyHash: string;
  /** 每个参考文件内容的 SHA-256（键 = path）：同 `bodyHash`，事务外算好。 */
  readonly referenceHashes: ReadonlyMap<string, string>;
  /**
   * `owner_edit` = 所有者在编辑器里写（本次写入不带污染）；`import` = 导入通道（本次写入带 `skill_import`）；`bot_write` = bot 自写
   * （SIGLA-2489，带 `actor`）。
   */
  readonly origin: Extract<SkillOrigin, "owner_edit" | "import" | "bot_write" | "copy_official">;
  /** `bot_write` 必填：写它的 bot（id + 显示名快照）、Run 与线程（Think session 名）。新建缺省可见范围 = 仅这个 bot（§8）。 */
  readonly actor?: SkillBotActor;
  /** 派生自（§7.1）：写入它的 Run 当时加载过的全部 skill 版本；缺省空。 */
  readonly derivedFrom?: readonly LoadedSkillVersion[];
  /** 本次写入通道带来的污染来源（编辑器为空）；新版本污染 = 父版本 ∪ 它（§5.1 谱系传递）。 */
  readonly writtenTaint: readonly TaintSource[];
  /** 写入时的扫描结论（§5.5）：拒收档已由调用方挡掉，这里只落盘。 */
  readonly scan: SkillScanResult;
  /** 编辑器 Change note（≤ 280）；null = 没写。 */
  readonly changeNote: string | null;
  /**
   * bot 自写确认卡批准时所有者在卡上补的目录描述（ADR-0307 §8「唯一可在卡上补的」，SIGLA-2490）：与新版本同一事务写入，不可信版本因此保持
   * 启用（新建的也启用）。缺省没有。
   */
  readonly catalogDescription?: SkillCatalogDescriptionWrite;
}

/** bot 自写版本的写入者（§7.1）。 */
export interface SkillBotActor {
  readonly botId: string;
  readonly botName: string;
  readonly runId: string | null;
  /** 写它的线程 = 该 bot 当时的 Think session 名（History「来自已删除的对话」按它判）。 */
  readonly threadId: string;
}

/** 恢复（§7.3）：把仍有内容的旧版本复制成新版本。 */
export interface SkillRestoreWrite {
  readonly skillId: string;
  readonly version: number;
  readonly baseVersion: number;
}

export interface SkillRepositoryOptions {
  /** 宿主事实端口（Bot 名单 / 审计落点 / Run 加载记录）。 */
  readonly host: SkillHostPort;
  /** 物理存储上限（字节）：缺省即代码常量，只给测试调小。 */
  readonly storageBytesLimit?: number;
}

/** 一次版本写入要落的东西（编辑器保存与恢复共用的单一写入口）。 */
export interface VersionPayload {
  readonly name: string;
  readonly title: string | null;
  readonly description: string;
  readonly requiredConnectionsJson: string;
  /** 规范透传字段（SIGLA-2487，v69）。 */
  readonly passthroughJson: string;
  readonly contentHash: string;
  readonly contentChars: number;
  /** `text` 缺省 = blob 已在库里（恢复复用目标版本的 blob）。 */
  readonly files: readonly {
    readonly path: string;
    readonly hash: string;
    readonly text?: string;
  }[];
  readonly origin: Extract<
    SkillOrigin,
    "owner_edit" | "import" | "bot_write" | "copy_official" | "restore" | "cascade_revoke"
  >;
  /** bot 自写的写入者；其余 null（所有者）。 */
  readonly actor: SkillBotActor | null;
  readonly changeNote: string | null;
  /** 本次写入的污染来源（恢复 = 目标版本的；其余由 `inheritParentTaint` 决定是否并入父版本）。 */
  readonly taintSources: readonly TaintSource[];
  /** true = 新版本污染 = 父版本 ∪ `taintSources`（编辑 / 导入）；false = 原样（恢复，§7.3）。 */
  readonly inheritParentTaint: boolean;
  readonly scanJson: string | null;
  readonly derivedFromJson: string;
  readonly restoredFrom: number | null;
  /** 确认卡上所有者补的目录描述（库状态，SIGLA-2490）：同一事务先写它，再判 §7.6 不变量 1；null = 没补。 */
  readonly catalogDescription: SkillCatalogDescriptionWrite | null;
}

/** 随写入一起落的目录描述：已规范化（`normalizeCatalogDescription`），hash 事务外算好（审计只记它）。 */
export interface SkillCatalogDescriptionWrite {
  readonly text: string;
  readonly sha256: string;
}

/** 级联撤销的结果（§7.4）。 */
export type SkillRevocationOutcome =
  | {
      readonly ok: true;
      readonly revocationId: string;
      readonly steps: readonly SkillRevocationStepView[];
      /** 回到不可信版本且没有目录描述、因此被 §7.6 不变量 1 停用的后代。 */
      readonly autoDisabled: readonly string[];
    }
  /** 预览之后库变了（重解与预览不同）：带新的求解，壳让所有者重看。 */
  | {
      readonly ok: false;
      readonly error: "revocation_changed";
      readonly steps: readonly SkillRevocationStepView[];
    }
  /** 某一步写入被拒（如配额）：整批回滚，什么都没落。 */
  | { readonly ok: false; readonly error: "revocation_failed"; readonly skillId: string };

/** `read_skill` 读到的当前版本。 */
export interface SkillReadResult extends LoadedSkillVersion {
  /** 该版本的污染来源（加载即污染，§5.1）。 */
  readonly taintSources: readonly TaintSource[];
  readonly name: string;
  readonly description: string;
  readonly body: string;
  /** 参考文件路径（按 path 排序）。 */
  readonly references: readonly string[];
}

/** `read_skill(name, path)` 读到的当前版本的一个参考文件。 */
export interface SkillReferenceReadResult extends LoadedSkillVersion {
  readonly taintSources: readonly TaintSource[];
  readonly name: string;
  readonly path: string;
  readonly content: string;
}

/**
 * 模型侧看到的口径（目录 / `read_skill` / `query`，ADR-0307 §4.1）：Run 所属的 bot 与它此刻的 connector 级授予（断开的连接不算）。
 */
export interface SkillModelView {
  readonly botId: string;
  readonly grants: ConnectorGrants;
}
