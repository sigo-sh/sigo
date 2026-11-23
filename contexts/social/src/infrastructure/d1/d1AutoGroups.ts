import type {
  AutoGroupReconcileRegistry,
  LandedAutoGroup,
} from "../../application/group/autoGroupReconcile";
import type { AutoGroupRegistry } from "../../application/group/marketGroupEntry";
import {
  BUILT_IN_AUTO_GROUP_TEMPLATES,
  parseAutoGroupTemplate,
  type AutoGroupTemplate,
  type AutoGroupTemplateKind,
} from "../../domain/group/autoGroupTemplate";
import type { SocialD1BatchSession, SocialD1Session, SocialD1Statement } from "./d1BlockRepository";

/**
 * SOCIAL_DB 的自动群登记（ADR-0280 §2 §4，SIGLA-2298）：`auto_groups` 守「一个群键至多一个活着的群」，
 * `group_market_bindings` 是粘性的市场绑定（未关闭的每个市场至多一行，部分唯一索引守）。
 */
export function createD1AutoGroupRegistry(db: SocialD1Session): AutoGroupRegistry {
  return {
    async activeBinding(marketRef) {
      const row = await db
        .prepare(
          "SELECT group_key FROM group_market_bindings WHERE market_ref = ? AND closed_at IS NULL",
        )
        .bind(marketRef)
        .first<{ group_key: string }>();
      return row?.group_key ?? null;
    },
    async groupIdOf(groupKey) {
      const row = await db
        .prepare("SELECT group_id FROM auto_groups WHERE group_key = ? AND retired_at IS NULL")
        .bind(groupKey)
        .first<{ group_id: string }>();
      if (row !== null) return row.group_id;
      // 合并源退休后，自动解析到这个键的新市场仍落到合并目标，不新建同名群（SIGLA-2314）。
      const merged = await db
        .prepare(
          `SELECT merged_into_group_id AS group_id FROM auto_groups
           WHERE group_key = ? AND merged_into_group_id IS NOT NULL
           ORDER BY retired_at DESC LIMIT 1`,
        )
        .bind(groupKey)
        .first<{ group_id: string }>();
      return merged?.group_id ?? null;
    },
    async claim({ groupKey, groupId, templateKind, now }) {
      await db
        .prepare(
          `INSERT INTO auto_groups (group_key, group_id, template_kind, created_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (group_key) WHERE retired_at IS NULL DO NOTHING`,
        )
        .bind(groupKey, groupId, templateKind, now)
        .run();
      const row = await db
        .prepare("SELECT group_id FROM auto_groups WHERE group_key = ? AND retired_at IS NULL")
        .bind(groupKey)
        .first<{ group_id: string }>();
      if (row === null) throw new Error(`auto_groups: claim of ${groupKey} vanished`);
      return row.group_id;
    },
    async bind(groupKey, marketRefs, now) {
      for (const marketRef of marketRefs)
        await db
          .prepare(
            `INSERT INTO group_market_bindings (market_ref, group_key, source, bound_at)
             VALUES (?, ?, 'auto', ?)
             ON CONFLICT (market_ref) WHERE closed_at IS NULL DO NOTHING`,
          )
          .bind(marketRef, groupKey, now)
          .run();
    },
  };
}

/**
 * 模板版本指针的缓存时长（SIGLA-2314 起不再使用）：运营改模板要求未覆盖的群**立即**生效，
 * 读路径每次都取 D1 的最新版本；解析结果按 `(kind, version)` 永久缓存（版本只追加、内容不可变）。
 */
export const AUTO_GROUP_TEMPLATE_TTL_MS = 0;

/**
 * SOCIAL_DB 的自动群对账读写（ADR-0280 §5，SIGLA-2300）：读已落地群 + 未关闭绑定、给 recurring 系列补新一期绑定、
 * outcome 群归档时关绑定、挑归档满保留期的群并删登记。群 DO 与 R2 的删除由壳（apps/server）做。
 */
export function createD1AutoGroupReconcile(db: SocialD1Session): AutoGroupReconcileRegistry {
  return {
    async landedGroups() {
      const rows = await db
        .prepare(
          `SELECT a.group_key, a.group_id, a.template_kind, b.market_ref
           FROM auto_groups a
           LEFT JOIN group_market_bindings b ON b.group_key = a.group_key AND b.closed_at IS NULL
           WHERE a.retired_at IS NULL
           ORDER BY a.group_key, b.market_ref`,
        )
        .all<{
          group_key: string;
          group_id: string;
          template_kind: "asset" | "outcome";
          market_ref: string | null;
        }>();
      const groups = new Map<string, { group: LandedAutoGroup; bindings: string[] }>();
      for (const row of rows.results) {
        const entry = groups.get(row.group_key) ?? {
          group: {
            groupKey: row.group_key,
            groupId: row.group_id,
            origin: row.template_kind,
            bindings: [],
          },
          bindings: [],
        };
        if (row.market_ref !== null) entry.bindings.push(row.market_ref);
        groups.set(row.group_key, entry);
      }
      return [...groups.values()].map(({ group, bindings }) => ({ ...group, bindings }));
    },
    async bind(groupKey, marketRefs, now) {
      for (const marketRef of marketRefs)
        await db
          .prepare(
            `INSERT INTO group_market_bindings (market_ref, group_key, source, bound_at)
             VALUES (?, ?, 'auto', ?)
             ON CONFLICT (market_ref) WHERE closed_at IS NULL DO NOTHING`,
          )
          .bind(marketRef, groupKey, now)
          .run();
    },
    async closeBindings(groupKey, now) {
      await db
        .prepare(
          "UPDATE group_market_bindings SET closed_at = ? WHERE group_key = ? AND closed_at IS NULL",
        )
        .bind(now, groupKey)
        .run();
    },
    async retire(groupKey, now) {
      await db
        .prepare("UPDATE auto_groups SET retired_at = ? WHERE group_key = ?")
        .bind(now, groupKey)
        .run();
    },
    async expiredGroups(cutoff, limit) {
      const rows = await db
        .prepare(
          `SELECT a.group_key, a.group_id
           FROM auto_groups a JOIN group_directory d ON d.group_id = a.group_id
           WHERE d.archived_at IS NOT NULL AND d.archived_at <= ?
           ORDER BY d.archived_at
           LIMIT ?`,
        )
        .bind(cutoff, limit)
        .all<{ group_key: string; group_id: string }>();
      return rows.results.map((row) => ({ groupKey: row.group_key, groupId: row.group_id }));
    },
    async forgetGroup(groupKey, groupId) {
      const row = await db
        .prepare("SELECT retired_at FROM auto_groups WHERE group_id = ?")
        .bind(groupId)
        .first<{ retired_at: string | null }>();
      // 退休代际的绑定在归档时已全部关闭；同一群键可能已有新代际，未关闭的绑定不能删。
      if (row?.retired_at !== null && row?.retired_at !== undefined)
        await db
          .prepare(
            "DELETE FROM group_market_bindings WHERE group_key = ? AND closed_at IS NOT NULL",
          )
          .bind(groupKey)
          .run();
      else
        await db
          .prepare("DELETE FROM group_market_bindings WHERE group_key = ?")
          .bind(groupKey)
          .run();
      await db.prepare("DELETE FROM auto_groups WHERE group_id = ?").bind(groupId).run();
      await db.prepare("DELETE FROM group_directory WHERE group_id = ?").bind(groupId).run();
      await db.prepare("DELETE FROM group_memberships WHERE group_id = ?").bind(groupId).run();
    },
  };
}

/**
 * 一个已落地自动群当前未关闭的绑定市场（群视图下发给壳算持仓徽章，SIGLA-2328）。群不是自动群 / 已退出登记 = 空。
 */
export function createD1AutoGroupBoundMarkets(
  db: SocialD1Session,
): (groupId: string) => Promise<readonly string[]> {
  return async (groupId) => {
    const rows = await db
      .prepare(
        `SELECT b.market_ref FROM auto_groups a
         JOIN group_market_bindings b ON b.group_key = a.group_key AND b.closed_at IS NULL
         WHERE a.group_id = ? AND a.retired_at IS NULL
         ORDER BY b.market_ref`,
      )
      .bind(groupId)
      .all<{ market_ref: string }>();
    return rows.results.map((row) => row.market_ref);
  };
}

/**
 * 条件写的守卫语句：紧跟在一条写之后，上一条实际改动的行数 ≠ 期望 → 插一行违反 NOT NULL 的数据让整批回滚。
 * D1 `batch` 是一个事务，SQLite 的 `changes()` 读的是上一条已完成的写——「检查归属」与「改指」因此在同一事务里，
 * 两次请求之间别的运营 / 对账改了绑定，这一批整体失败（`BindingConflictError`），不会静默覆盖别人的改动。
 */
const CHANGES_GUARD = `INSERT INTO group_market_bindings (market_ref, group_key, source, bound_at)
  SELECT NULL, NULL, NULL, NULL WHERE changes() <> ?`;

/** 条件写的期望没兑现：读到的绑定在写之前被别人改了。 */
export class BindingConflictError extends Error {
  constructor() {
    super("BINDING_CONFLICT");
    this.name = "BindingConflictError";
  }
}

const isGuardViolation = (error: unknown): boolean =>
  error instanceof Error && /NOT NULL constraint failed: group_market_bindings/.test(error.message);

/** 运营台的绑定改指 / 合并 / 拆分（ADR-0280 §2 §3，SIGLA-2314 / 2346）：绑定是粘性的，只有运营能改。 */
export interface AutoGroupBindingOps {
  /** 一个群键当前未关闭的绑定。 */
  marketRefs(groupKey: string): Promise<readonly string[]>;
  /** 一批市场当前未关闭的绑定（市场 → 群键；没有落库绑定的市场不出现）。一条语句，不按市场逐条查。 */
  activeBindings(marketRefs: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /**
   * 运营改指（SIGLA-2346，`source = operator`），一个事务：
   *  * `stored`：此刻落库绑定在 `fromGroupKey` 的市场——带 `group_key = from` 守卫改指；
   *  * `computed`：虚群现算解析到源群、还没落库的市场——新插一行（此刻已有落库绑定 = 冲突）。
   * 任一市场的期望没兑现（别人已改绑 / 已落库）整批回滚并抛 `BindingConflictError`。返回改了几条。
   */
  assign(input: {
    readonly fromGroupKey: string;
    readonly toGroupKey: string;
    readonly stored: readonly string[];
    readonly computed: readonly string[];
    readonly now: string;
  }): Promise<number>;
  /** 合并：源群键全部未关闭的绑定改指目标（一条语句；返回改了几条）。 */
  assignAll(input: {
    readonly fromGroupKey: string;
    readonly toGroupKey: string;
    readonly now: string;
  }): Promise<number>;
  /** 合并源退出自动群登记：不再参与生命周期对账；记录合并目标供之后的自动解析跟随。幂等。 */
  retire(groupKey: string, now: string, mergedIntoGroupId: string): Promise<void>;
}

export function createD1AutoGroupBindingOps(db: SocialD1BatchSession): AutoGroupBindingOps {
  return {
    async marketRefs(groupKey) {
      const rows = await db
        .prepare(
          "SELECT market_ref FROM group_market_bindings WHERE group_key = ? AND closed_at IS NULL ORDER BY market_ref",
        )
        .bind(groupKey)
        .all<{ market_ref: string }>();
      return rows.results.map((row) => row.market_ref);
    },

    async activeBindings(marketRefs) {
      if (marketRefs.length === 0) return new Map();
      const rows = await db
        .prepare(
          `SELECT market_ref, group_key FROM group_market_bindings
           WHERE closed_at IS NULL AND market_ref IN (SELECT value FROM json_each(?))`,
        )
        .bind(JSON.stringify(marketRefs))
        .all<{ market_ref: string; group_key: string }>();
      return new Map(rows.results.map((row) => [row.market_ref, row.group_key]));
    },

    async assign({ fromGroupKey, toGroupKey, stored, computed, now }) {
      const statements: SocialD1Statement[] = [];
      if (stored.length > 0)
        statements.push(
          db
            .prepare(
              `UPDATE group_market_bindings SET group_key = ?, source = 'operator', bound_at = ?
               WHERE closed_at IS NULL AND group_key = ? AND market_ref IN (SELECT value FROM json_each(?))`,
            )
            .bind(toGroupKey, now, fromGroupKey, JSON.stringify(stored)),
          db.prepare(CHANGES_GUARD).bind(stored.length),
        );
      if (computed.length > 0)
        statements.push(
          db
            .prepare(
              `INSERT INTO group_market_bindings (market_ref, group_key, source, bound_at)
               SELECT value, ?, 'operator', ? FROM json_each(?) WHERE true
               ON CONFLICT (market_ref) WHERE closed_at IS NULL DO NOTHING`,
            )
            .bind(toGroupKey, now, JSON.stringify(computed)),
          db.prepare(CHANGES_GUARD).bind(computed.length),
        );
      if (statements.length === 0) return 0;
      try {
        await db.batch(statements);
      } catch (error) {
        if (isGuardViolation(error)) throw new BindingConflictError();
        throw error;
      }
      return stored.length + computed.length;
    },

    async assignAll({ fromGroupKey, toGroupKey, now }) {
      const [result] = await db.batch([
        db
          .prepare(
            `UPDATE group_market_bindings SET group_key = ?, source = 'operator', bound_at = ?
             WHERE group_key = ? AND closed_at IS NULL`,
          )
          .bind(toGroupKey, now, fromGroupKey),
      ]);
      return result?.meta.changes ?? 0;
    },

    async retire(groupKey, now, mergedIntoGroupId) {
      await db
        .prepare(
          "UPDATE auto_groups SET retired_at = ?, merged_into_group_id = ? WHERE group_key = ? AND retired_at IS NULL",
        )
        .bind(now, mergedIntoGroupId, groupKey)
        .run();
    },
  };
}

/** isolate 内缓存：按 `(kind, version)` 的解析结果（版本只追加、内容不可变，永久有效）。 */
const templatesByVersion = new Map<string, AutoGroupTemplate>();

/** 测试 / 配置重置后清掉按版本缓存（版本号会被测试重复使用）。 */
export function clearAutoGroupTemplateCache(): void {
  templatesByVersion.clear();
}

/**
 * 当前版本的自动群模板（ADR-0280 §6「群引用模板」）：每次都取最新版本（运营改模板立即生效），
 * 只缓存解析结果。读不到 / 解析失败退回内置 v1——落地与群页都不因模板表故障失败。
 */
export function createD1AutoGroupTemplates(
  db: SocialD1Session,
  _nowMs: () => number,
): (kind: AutoGroupTemplateKind) => Promise<AutoGroupTemplate> {
  const read = async (kind: AutoGroupTemplateKind): Promise<AutoGroupTemplate> => {
    const row = await db
      .prepare(
        "SELECT version, body_json FROM auto_group_templates WHERE kind = ? ORDER BY version DESC LIMIT 1",
      )
      .bind(kind)
      .first<{ version: number; body_json: string }>();
    if (row === null) throw new Error(`auto_group_templates: no ${kind} template`);
    const key = `${kind}:${row.version}`;
    const cached = templatesByVersion.get(key);
    if (cached !== undefined) return cached;
    const template = parseAutoGroupTemplate(kind, row.version, row.body_json);
    if (template === null) throw new Error(`auto_group_templates: bad ${key}`);
    templatesByVersion.set(key, template);
    return template;
  };
  return (kind) => read(kind).catch(() => BUILT_IN_AUTO_GROUP_TEMPLATES[kind]);
}
