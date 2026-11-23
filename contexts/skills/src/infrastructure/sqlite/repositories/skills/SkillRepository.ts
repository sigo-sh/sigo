import type { LoadedSkillVersion, TaintSource } from "@sigla/agent-tooling";

import type { SkillAutoDisableReason } from "../../../../domain/skills/skillAudit";
import type { SkillCatalogEntry } from "../../../../domain/skills/skillCatalog";
import type {
  SkillRevocationRoot,
  SkillRevocationStep,
  SkillRevocationStepView,
} from "../../../../domain/skills/skillLineage";
import {
  SKILL_STORAGE_BYTES_LIMIT,
  type OfficialCatalogItem,
  type OfficialSkillEntry,
  type OfficialSkillStateRequest,
  type OfficialSkillWriteError,
  type SkillAutoDisabled,
  type SkillDetail,
  type SkillHardDeleted,
  type SkillLibraryUsage,
  type SkillStateError,
  type SkillStateRequest,
  type SkillSummary,
  type SkillVersionContent,
  type SkillVersionSummary,
} from "../../../../domain/skills/skillProtocol";
import type { RepositoryContext } from "../context";
import { OfficialSkillStore } from "./OfficialSkillStore";
import { SkillModelReads } from "./SkillModelReads";
import { SkillRecords } from "./SkillRecords";
import { SkillRevocationStore } from "./SkillRevocationStore";
import { SkillStateStore } from "./SkillStateStore";
import { SkillStorageQuota } from "./SkillStorageQuota";
import type {
  SkillModelView,
  SkillReadResult,
  SkillReferenceReadResult,
  SkillRepositoryOptions,
  SkillRestoreWrite,
  SkillRevocationOutcome,
  SkillThreadRef,
  SkillVersionWrite,
  SkillWriteOutcome,
} from "./skillStoreTypes";
import { SkillVersionStore } from "./SkillVersionStore";

export type {
  SkillThreadRef,
  SkillWriteRejection,
  SkillWriteOutcome,
  SkillVersionWrite,
  SkillBotActor,
  SkillRestoreWrite,
  SkillRepositoryOptions,
  SkillCatalogDescriptionWrite,
  SkillRevocationOutcome,
  SkillReadResult,
  SkillReferenceReadResult,
  SkillModelView,
} from "./skillStoreTypes";

/**
 * Skill 库（schema v65 / v67，ADR-0307 §3）的门面：按职责拆成几个 store（共享同一个 RepositoryContext、同一 `transactionSync`），对外仍是
 * `db.skills` 一个入口。写只有 {@link SkillVersionStore.writeVersion} 一个入口：一个事务里 `baseVersion` 检查 → 配额 → 内容寻址写 blob →
 * 版本 + 清单 → 当前版本。内容变化只在版本表，库状态变化（启停、可见范围、调用方式）写所有者级审计（§7.5）。
 */
export class SkillRepository {
  private readonly records: SkillRecords;
  private readonly quota: SkillStorageQuota;
  private readonly versionStore: SkillVersionStore;
  private readonly official: OfficialSkillStore;
  private readonly state: SkillStateStore;
  private readonly revocation: SkillRevocationStore;
  private readonly model: SkillModelReads;

  constructor(ctx: RepositoryContext, options: SkillRepositoryOptions) {
    this.records = new SkillRecords(ctx, options.host);
    this.quota = new SkillStorageQuota(ctx, options.storageBytesLimit ?? SKILL_STORAGE_BYTES_LIMIT);
    this.versionStore = new SkillVersionStore(ctx, this.quota, this.records);
    this.official = new OfficialSkillStore(ctx, this.records);
    this.state = new SkillStateStore(ctx, this.records);
    this.revocation = new SkillRevocationStore(ctx, this.records, this.versionStore);
    this.model = new SkillModelReads(ctx, this.records);
  }

  // —— 详情 / 列表 / 显示名（SkillRecords）

  list(): SkillSummary[] {
    return this.records.list();
  }

  get(skillId: string): SkillDetail | null {
    return this.records.get(skillId);
  }

  officialEntry(key: string): OfficialSkillEntry | null {
    return this.records.officialEntry(key);
  }

  labels(skillIds: readonly string[]): Map<string, string> {
    return this.records.labels(skillIds);
  }

  idByName(name: string): { readonly skillId: string; readonly currentVersion: number } | null {
    return this.records.idByName(name);
  }

  // —— 容量（SkillStorageQuota）

  usage(): SkillLibraryUsage {
    return this.quota.usage();
  }

  // —— 版本写入与 History（SkillVersionStore）

  writeVersion(input: SkillVersionWrite): SkillWriteOutcome {
    return this.versionStore.writeVersion(input);
  }

  restoreVersion(input: SkillRestoreWrite): SkillWriteOutcome {
    return this.versionStore.restoreVersion(input);
  }

  versions(skillId: string): SkillVersionSummary[] | null {
    return this.versionStore.versions(skillId);
  }

  botWritesSince(since: string): number {
    return this.versionStore.botWritesSince(since);
  }

  // —— 官方引用条目（OfficialSkillStore）

  officialEntries(): OfficialSkillEntry[] {
    return this.official.officialEntries();
  }

  officialCatalog(): OfficialCatalogItem[] {
    return this.official.officialCatalog();
  }

  addOfficial(key: string): OfficialSkillEntry | OfficialSkillWriteError {
    return this.official.addOfficial(key);
  }

  addOfficialForBot(key: string, botId: string): OfficialSkillEntry | OfficialSkillWriteError {
    return this.official.addOfficialForBot(key, botId);
  }

  setOfficialState(
    key: string,
    patch: OfficialSkillStateRequest,
  ): OfficialSkillEntry | OfficialSkillWriteError {
    return this.official.setOfficialState(key, patch);
  }

  removeOfficial(key: string): boolean {
    return this.official.removeOfficial(key);
  }

  preinstallOfficial(keys: readonly string[]): string[] {
    return this.official.preinstallOfficial(keys);
  }

  // —— 库状态 / 线程副本索引（SkillStateStore）

  botWritesEnabled(): boolean {
    return this.state.botWritesEnabled();
  }

  setBotWritesEnabled(enabled: boolean): void {
    return this.state.setBotWritesEnabled(enabled);
  }

  setState(
    skillId: string,
    patch: Omit<SkillStateRequest, "catalogDescription"> & {
      readonly catalogDescription?: string | null;
      readonly catalogDescriptionSha256?: string | null;
    },
  ): SkillDetail | SkillStateError {
    return this.state.setState(skillId, patch);
  }

  removeBotFromScopes(botId: string): SkillAutoDisabled[] {
    return this.state.removeBotFromScopes(botId);
  }

  autoDisable(skillId: string, reason: Exclude<SkillAutoDisableReason, "bot_deleted">): boolean {
    return this.state.autoDisable(skillId, reason);
  }

  removedThreadRefs(limit: number): SkillThreadRef[] {
    return this.state.removedThreadRefs(limit);
  }

  forgetThreadRefs(refs: readonly SkillThreadRef[]): void {
    return this.state.forgetThreadRefs(refs);
  }

  markLoaded(skillIds: readonly string[], at: Date): void {
    return this.state.markLoaded(skillIds, at);
  }

  addThreadRefs(refs: readonly SkillThreadRef[]): void {
    return this.state.addThreadRefs(refs);
  }

  // —— 硬删与级联撤销（SkillRevocationStore）

  hardDelete(
    skillId: string,
    options: { readonly cascade?: boolean } = {},
  ): SkillHardDeleted | null | "revocation_failed" {
    return this.revocation.hardDelete(skillId, options);
  }

  previewRevocation(root: SkillRevocationRoot): SkillRevocationStepView[] {
    return this.revocation.previewRevocation(root);
  }

  revoke(
    root: SkillRevocationRoot,
    expected: readonly SkillRevocationStep[],
  ): SkillRevocationOutcome {
    return this.revocation.revoke(root, expected);
  }

  // —— 模型侧的读（SkillModelReads）

  catalog(view: SkillModelView): SkillCatalogEntry[] {
    return this.model.catalog(view);
  }

  readForModel(name: string, view: SkillModelView): SkillReadResult | null {
    return this.model.readForModel(name, view);
  }

  readReferenceForModel(
    name: string,
    path: string,
    view: SkillModelView,
  ): SkillReferenceReadResult | "skill_not_found" | "reference_not_found" {
    return this.model.readReferenceForModel(name, path, view);
  }

  mentionable(skillId: string, view: SkillModelView): LoadedSkillVersion | null {
    return this.model.mentionable(skillId, view);
  }

  loadedVersion(
    skillId: string,
    version: number,
  ): (LoadedSkillVersion & { readonly taintSources: readonly TaintSource[] }) | null {
    return this.model.loadedVersion(skillId, version);
  }

  versionContent(skillId: string, version: number): SkillVersionContent | null {
    return this.model.versionContent(skillId, version);
  }

  recentlyUsedNames(botId: string, limit: number): string[] {
    return this.model.recentlyUsedNames(botId, limit);
  }

  versionLabels(
    items: readonly { readonly skillId: string; readonly version: number }[],
  ): Map<string, string> {
    return this.model.versionLabels(items);
  }
}
