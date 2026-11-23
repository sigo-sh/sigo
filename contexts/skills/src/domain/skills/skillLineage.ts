import { z } from "zod";

import {
  LoadedSkillVersionSchema,
  TaintSourceSchema,
  type LoadedSkillOrigin,
  type SkillOrigin,
  type SkillTrust,
  type TaintSource,
} from "@sigla/agent-tooling";

// Skill 谱系与级联撤销（ADR-0307 §7.1 派生自 / §7.4 级联撤销，SIGLA-2491）。纯函数、零运行时依赖之外只用 zod，DO 落地与两壳预览共用同一份判据。
//
// 一个版本「属于某谱系」（下称坏版本）当且仅当：
// - 种子：根是 skill 时，根 skill 的全部版本；根是污染来源时，污染来源集合含该来源的版本；
// - 派生自边：它的派生自里有坏版本，或指向根 skill（被删的根只剩快照，按 skillId 认）；
// - 污染来源边：它的污染来源里有 `skill` 来源指向坏版本（`<skillId>@<version>`）；
// - 版本链：普通版本继承父版本（所有者在坏内容上手改仍带着它）；恢复只看复制的目标（§7.3 恢复复制目标的信任与派生自）；
//   级联撤销出的版本同理只看它复制的那一版（按 `contentHash` 找同 skill 更早的非撤销版本）。
// 求传递闭包（跨 skill 可成环，迭代到不动点）。后代 = 当前版本是坏版本的 skill：有「不含该谱系、仍有内容」的最近版本 → 回到它
// （`origin = cascade_revoke`），否则停用；根 skill 恒停用。

/**
 * 派生自的一项（§7.1）：写入它的 Run 当时加载过的 skill 版本（含可信的）。被删 skill 在后代里留 id + 版本 + hash 快照（§7.4），
 * `contentHash` 只在硬删时补上——之后仍可查派生。
 */
export const SkillDerivationSchema = LoadedSkillVersionSchema.extend({
  contentHash: z.string().length(64).optional(),
});
export type SkillDerivation = z.infer<typeof SkillDerivationSchema>;

/** 落库读回的派生自：坏形状的项丢弃（展示 / 求解用，不参与写入判定）。 */
export function parseSkillDerivations(value: unknown): SkillDerivation[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const parsed = SkillDerivationSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

/** 级联撤销从哪出发：一个 skill（「Revoke and trace descendants」）或一个污染来源（「Find skills from this source」）。 */
export const SkillRevocationRootSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("skill"), skillId: z.string().min(1).max(64) }),
  z.strictObject({ kind: z.literal("source"), source: TaintSourceSchema }),
]);
export type SkillRevocationRoot = z.infer<typeof SkillRevocationRootSchema>;

/** 求解要看的版本元数据。 */
export interface SkillLineageVersion {
  readonly skillId: string;
  readonly version: number;
  readonly parentVersion: number | null;
  readonly origin: SkillOrigin;
  readonly restoredFrom: number | null;
  readonly contentHash: string;
  readonly contentPruned: boolean;
  readonly taintSources: readonly TaintSource[];
  readonly derivedFrom: readonly Pick<SkillDerivation, "skillId" | "version">[];
}

/** 求解要看的库状态。 */
export interface SkillLineageSkill {
  readonly skillId: string;
  readonly currentVersion: number;
}

/**
 * 一个 skill 的处置：`revert` = 出 `origin = cascade_revoke` 的新版本复制 `toVersion`（信任按恢复规则复制目标）；`disable` = 停用（根 skill，或
 * 没有不含该谱系的版本可回）。
 */
export type SkillRevocationStep =
  | {
      readonly skillId: string;
      readonly action: "revert";
      readonly fromVersion: number;
      readonly toVersion: number;
      readonly toTrust: SkillTrust;
    }
  | {
      readonly skillId: string;
      readonly action: "disable";
      readonly fromVersion: number;
      /** true = 这是根 skill 本身。 */
      readonly root: boolean;
    };

const keyOf = (skillId: string, version: number) => `${skillId}@${String(version)}`;

function sameSource(a: TaintSource, b: TaintSource): boolean {
  return (
    a.kind === b.kind &&
    (a.connector ?? "") === (b.connector ?? "") &&
    (a.connection ?? "") === (b.connection ?? "") &&
    a.ref === b.ref
  );
}

/**
 * 坏版本集合（键 `<skillId>@<version>`）。`versions` 是全库版本元数据（任意顺序）。
 */
export function skillLineageVersions(
  root: SkillRevocationRoot,
  versions: readonly SkillLineageVersion[],
): Set<string> {
  const bySkill = new Map<string, SkillLineageVersion[]>();
  for (const item of versions) {
    const list = bySkill.get(item.skillId) ?? [];
    list.push(item);
    bySkill.set(item.skillId, list);
  }
  for (const list of bySkill.values()) list.sort((a, b) => a.version - b.version);
  const rootSkillId = root.kind === "skill" ? root.skillId : null;
  const bad = new Set<string>();
  const isBad = (skillId: string, version: number) =>
    skillId === rootSkillId || bad.has(keyOf(skillId, version));

  /** 撤销版本复制的那一版：同 skill 更早、同 hash 的非撤销版本（找不到按父版本）。 */
  const copiedFrom = (item: SkillLineageVersion, list: readonly SkillLineageVersion[]) =>
    list.find(
      (other) =>
        other.version < item.version &&
        other.origin !== "cascade_revoke" &&
        other.contentHash === item.contentHash,
    )?.version ?? item.parentVersion;

  const seeded = (item: SkillLineageVersion) =>
    root.kind === "skill"
      ? item.skillId === root.skillId
      : item.taintSources.some((source) => sameSource(source, root.source));

  const viaEdges = (item: SkillLineageVersion) =>
    item.derivedFrom.some((ref) => isBad(ref.skillId, ref.version)) ||
    item.taintSources.some((source) => {
      if (source.kind !== "skill") return false;
      const at = source.ref.lastIndexOf("@");
      const version = Number(source.ref.slice(at + 1));
      return at > 0 && Number.isSafeInteger(version) && isBad(source.ref.slice(0, at), version);
    });

  const viaChain = (item: SkillLineageVersion, list: readonly SkillLineageVersion[]) => {
    const from =
      item.origin === "restore"
        ? item.restoredFrom
        : item.origin === "cascade_revoke"
          ? copiedFrom(item, list)
          : item.parentVersion;
    return from !== null && bad.has(keyOf(item.skillId, from));
  };

  // 不动点：每轮按 skill 内版本升序走（版本链一轮传完），跨 skill 的边靠多轮
  let changed = true;
  while (changed) {
    changed = false;
    for (const list of bySkill.values()) {
      for (const item of list) {
        const key = keyOf(item.skillId, item.version);
        if (bad.has(key)) continue;
        if (seeded(item) || viaEdges(item) || viaChain(item, list)) {
          bad.add(key);
          changed = true;
        }
      }
    }
  }
  return bad;
}

/**
 * 级联撤销求解（§7.4）：根 skill 停用；当前版本属于该谱系的其他 skill 各给一步——回到不含该谱系、仍有内容的最近版本，或停用。
 * 根 skill 在前，其余按 skillId 排序（预览与落地同序，确认时整份比对）。根 skill 不在 `skills` 里（已删）时只出后代。
 */
export function solveSkillRevocation(
  root: SkillRevocationRoot,
  skills: readonly SkillLineageSkill[],
  versions: readonly SkillLineageVersion[],
): SkillRevocationStep[] {
  const bad = skillLineageVersions(root, versions);
  const steps: SkillRevocationStep[] = [];
  const sorted = [...skills].sort((a, b) =>
    a.skillId < b.skillId ? -1 : a.skillId > b.skillId ? 1 : 0,
  );
  for (const skill of sorted) {
    const isRoot = root.kind === "skill" && skill.skillId === root.skillId;
    if (!isRoot && !bad.has(keyOf(skill.skillId, skill.currentVersion))) continue;
    if (isRoot) {
      steps.unshift({
        skillId: skill.skillId,
        action: "disable",
        fromVersion: skill.currentVersion,
        root: true,
      });
      continue;
    }
    const target = versions
      .filter(
        (item) =>
          item.skillId === skill.skillId &&
          item.version < skill.currentVersion &&
          !item.contentPruned &&
          !bad.has(keyOf(item.skillId, item.version)),
      )
      .reduce<SkillLineageVersion | null>(
        (latest, item) => (latest === null || item.version > latest.version ? item : latest),
        null,
      );
    steps.push(
      target === null
        ? {
            skillId: skill.skillId,
            action: "disable",
            fromVersion: skill.currentVersion,
            root: false,
          }
        : {
            skillId: skill.skillId,
            action: "revert",
            fromVersion: skill.currentVersion,
            toVersion: target.version,
            toTrust: target.taintSources.length === 0 ? "trusted" : "untrusted",
          },
    );
  }
  return steps;
}

/** 两份求解结果相同吗（确认时与预览比对：中间库变了即拒，让所有者重看预览）。 */
export function sameSkillRevocation(
  a: readonly SkillRevocationStep[],
  b: readonly SkillRevocationStep[],
): boolean {
  return (
    JSON.stringify(a.map(skillRevocationStepOf)) === JSON.stringify(b.map(skillRevocationStepOf))
  );
}

/** 只留求解字段（预览行带的显示名 / 启停不参与比对，也不进确认体）。 */
export function skillRevocationStepOf(step: SkillRevocationStep): SkillRevocationStep {
  return step.action === "revert"
    ? {
        skillId: step.skillId,
        action: step.action,
        fromVersion: step.fromVersion,
        toVersion: step.toVersion,
        toTrust: step.toTrust,
      }
    : {
        skillId: step.skillId,
        action: step.action,
        fromVersion: step.fromVersion,
        root: step.root,
      };
}

/** 预览 / 落地回执里的一步：带 skill 现在的显示名与启停（壳据此渲染「回到 vN」「停用」）。 */
export type SkillRevocationStepView = SkillRevocationStep & {
  readonly label: string;
  readonly enabled: boolean;
};

/** `POST /skills/revocations/preview` 的回执：根与各 skill 的处置（空 = 没有受影响的 skill）。 */
export interface SkillRevocationPreview {
  readonly root: SkillRevocationRoot;
  readonly steps: readonly SkillRevocationStepView[];
}

/** 级联撤销落地回执：批次 id + 实际执行的各步。 */
export interface SkillRevocationResult extends SkillRevocationPreview {
  readonly revocationId: string;
}

/** 确认体：根 + 预览里看到的各步（DO 在事务里重解，不同即拒 `revocation_changed`）。 */
export const SkillRevocationRequestSchema = z.strictObject({
  root: SkillRevocationRootSchema,
  expected: z
    .array(
      z.union([
        z.strictObject({
          skillId: z.string().min(1).max(64),
          action: z.literal("revert"),
          fromVersion: z.int().min(1),
          toVersion: z.int().min(1),
          toTrust: z.enum(["trusted", "untrusted"]),
        }),
        z.strictObject({
          skillId: z.string().min(1).max(64),
          action: z.literal("disable"),
          fromVersion: z.int().min(1),
          root: z.boolean(),
        }),
      ]),
    )
    .max(200),
});
export type SkillRevocationRequest = z.infer<typeof SkillRevocationRequestSchema>;

/** 撤销批次的所有者级审计（§7.5）：`detail = { revocationId, root, steps }`——只记 id、版本与来源，不记 name 与正文。 */
export interface SkillRevocationAudit {
  readonly revocationId: string;
  readonly root: SkillRevocationRoot;
  readonly steps: readonly SkillRevocationStep[];
  readonly actor: "owner";
}

/** 后代自动填的 Change note（§7.4，只给所有者看、永不进模型上下文）。 */
export function skillCascadeChangeNote(input: {
  readonly toVersion: number;
  readonly revocationId: string;
}): string {
  return `Rolled back to v${String(input.toVersion)} by a cascade revoke (${input.revocationId}).`;
}

/**
 * 派生自的展示行（详情「来源与信任」面板）：skill 已删时 `label` 为 null、`contentHash` 是删前快照。复制为我的派生自官方 skill（`origin =
 * official`）：`officialKey` 非空，壳按 key 显示官方标题（lingui）+ 平台版本（SIGLA-2494）。
 */
export interface SkillDerivationView {
  readonly skillId: string;
  readonly version: number;
  readonly trust: SkillTrust;
  readonly origin: LoadedSkillOrigin;
  /** skill 现在的显示名；null = 已删（官方项恒为 key）。 */
  readonly label: string | null;
  readonly contentHash: string | null;
  /** 官方 skill 的 key（由官方条目 id 派生）；所有者 skill → null。 */
  readonly officialKey: string | null;
}

/** 删除确认里列的后代（§7.4）：同一份级联撤销求解，去掉根自己的停用步（根要被删）。 */
export function skillRevocationDescendants<T extends SkillRevocationStep>(
  steps: readonly T[],
): T[] {
  return steps.filter((step) => !(step.action === "disable" && step.root));
}
