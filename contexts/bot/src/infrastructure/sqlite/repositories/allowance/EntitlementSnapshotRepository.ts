import { z } from "zod";

import { EntitlementSnapshotSchema, type EntitlementSnapshot } from "@sigla/agent-tooling";
import { fromJson, isoTime, toJson } from "@sigla/do-sqlite";

import type { RepositoryContext } from "../context";

type SnapshotRow = {
  plan_key: string;
  access_until: string | null;
  version: number;
  features_json: string;
};

const FeaturesPayloadSchema = z.strictObject({
  v: z.literal(1),
  features: EntitlementSnapshotSchema.shape.features,
});

/**
 * `entitlement_snapshot` 单行（SIGLA-1950，ADR-0239 §6）：最近一次会话带来的权益。没有行 = 从未带过会话（按 free）。
 * 读回的行校验不过视同没有（fail-closed 到 free，不让坏行放大额度）。
 */
export class EntitlementSnapshotRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  get(): EntitlementSnapshot | null {
    const [row] = this.ctx.storage.sql
      .exec<SnapshotRow>(
        "SELECT plan_key, access_until, version, features_json FROM bot_entitlement_snapshot WHERE id = 1",
      )
      .toArray();
    if (row === undefined) return null;
    const features = FeaturesPayloadSchema.safeParse(fromJson(row.features_json));
    const snapshot = EntitlementSnapshotSchema.safeParse({
      planKey: row.plan_key,
      accessUntil: row.access_until,
      version: row.version,
      features: features.success ? features.data.features : null,
    });
    return snapshot.success ? snapshot.data : null;
  }

  /**
   * 按 `version` 失效，并兜住同版本下的目录改动（运营直接改 `plan_features` 不 bump version）：任一字段变了才改写，每个请求都带
   * 会话、同值不写。
   */
  record(snapshot: EntitlementSnapshot): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_entitlement_snapshot (id, plan_key, access_until, version, features_json, recorded_at)
       VALUES (1, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET plan_key = excluded.plan_key, access_until = excluded.access_until,
         version = excluded.version, features_json = excluded.features_json, recorded_at = excluded.recorded_at
       WHERE bot_entitlement_snapshot.version <> excluded.version
         OR bot_entitlement_snapshot.plan_key <> excluded.plan_key
         OR bot_entitlement_snapshot.access_until IS NOT excluded.access_until
         OR bot_entitlement_snapshot.features_json <> excluded.features_json`,
      snapshot.planKey,
      snapshot.accessUntil,
      snapshot.version,
      toJson(FeaturesPayloadSchema.parse({ v: 1, features: snapshot.features })),
      isoTime(this.ctx.now()),
    );
  }
}
