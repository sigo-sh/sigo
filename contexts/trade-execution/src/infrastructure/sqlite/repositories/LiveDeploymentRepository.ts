import type { ToolNetwork } from "@sigla/agent-tooling";
import { isoTime } from "@sigla/do-sqlite";

import type {
  LiveDeploymentGrant,
  LiveGrantStatus,
  LiveRetireReason,
} from "../../../domain/entities/liveDeploymentGrant";
import type { RepositoryContext } from "./context";

type GrantRow = {
  grant_id: string;
  deployment_id: string | null;
  network: ToolNetwork;
  coin: string;
  script_version: string | null;
  status: LiveGrantStatus;
  granted_at: string;
  expires_at: number;
  bound_at: string | null;
  retired_at: string | null;
  retire_reason: LiveRetireReason | null;
};

const COLUMNS = `grant_id, deployment_id, network, coin, script_version, status, granted_at, expires_at, bound_at, retired_at, retire_reason`;

/** `te_live_deployments`（SIG-90）：实盘部署名册。状态迁移都是带旧状态条件的单条 UPDATE，重复调用不会改坏。 */
export class LiveDeploymentRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 登记一份授权（`granted`）；同一 `grantId` 重复登记不动（批准的重试幂等）。 */
  grant(input: {
    readonly grantId: string;
    readonly network: ToolNetwork;
    readonly coin: string;
    readonly scriptVersion: string | null;
    readonly expiresAt: number;
  }): LiveDeploymentGrant {
    this.ctx.storage.sql.exec(
      `INSERT INTO te_live_deployments (grant_id, network, coin, script_version, status, granted_at, expires_at)
       VALUES (?, ?, ?, ?, 'granted', ?, ?) ON CONFLICT (grant_id) DO NOTHING`,
      input.grantId,
      input.network,
      input.coin,
      input.scriptVersion,
      isoTime(this.ctx.now()),
      input.expiresAt,
    );
    return this.byGrant(input.grantId)!;
  }

  byGrant(grantId: string): LiveDeploymentGrant | null {
    return this.one(`SELECT ${COLUMNS} FROM te_live_deployments WHERE grant_id = ?`, grantId);
  }

  byDeployment(deploymentId: string): LiveDeploymentGrant | null {
    return this.one(
      `SELECT ${COLUMNS} FROM te_live_deployments WHERE deployment_id = ?`,
      deploymentId,
    );
  }

  /** 绑部署、转 `live`；授权不在 `granted`（被别的调用先绑了 / 退役了）→ null。 */
  bind(grantId: string, deploymentId: string): LiveDeploymentGrant | null {
    const changed = this.ctx.storage.sql
      .exec(
        `UPDATE te_live_deployments SET status = 'live', deployment_id = ?, bound_at = ?
         WHERE grant_id = ? AND status = 'granted' RETURNING grant_id`,
        deploymentId,
        isoTime(this.ctx.now()),
        grantId,
      )
      .toArray().length;
    return changed > 0 ? this.byGrant(grantId) : null;
  }

  /**
   * 退役（已退役的不动，原因保留第一次）；回退役后的那行，找不到 / 本就退役为 null。按部署退没退役的任一行；**按授权只退还没绑部署的**
   *（`granted`）：已绑的部署只能按部署 id 退，免得开部署的重试 / 重投拿同一份授权误退一个正在跑的部署。
   */
  retire(
    key: { readonly grantId: string } | { readonly deploymentId: string },
    reason: LiveRetireReason,
  ): LiveDeploymentGrant | null {
    const [column, value] =
      "grantId" in key ? ["grant_id", key.grantId] : ["deployment_id", key.deploymentId];
    const rows = this.ctx.storage.sql
      .exec<{ grant_id: string }>(
        `UPDATE te_live_deployments SET status = 'retired', retired_at = ?, retire_reason = ?
         WHERE ${column} = ? AND ${"grantId" in key ? "status = 'granted'" : "status != 'retired'"} RETURNING grant_id`,
        isoTime(this.ctx.now()),
        reason,
        value,
      )
      .toArray();
    const row = rows[0];
    return row === undefined ? null : this.byGrant(row.grant_id);
  }

  /** 没绑就过了作废时刻的（节拍逐批退役）。 */
  expireDue(nowMs: number): number {
    return this.ctx.storage.sql
      .exec(
        `UPDATE te_live_deployments SET status = 'retired', retired_at = ?, retire_reason = 'expired'
         WHERE status = 'granted' AND expires_at <= ? RETURNING grant_id`,
        isoTime(this.ctx.now()),
        nowMs,
      )
      .toArray().length;
  }

  /** 最早的作废时刻（DO 节拍据此拨 alarm）；没有为 null。 */
  nextExpiry(): number | null {
    const [row] = this.ctx.storage.sql
      .exec<{
        at: number | null;
      }>(`SELECT MIN(expires_at) AS at FROM te_live_deployments WHERE status = 'granted'`)
      .toArray();
    return row?.at ?? null;
  }

  /** 没退役的（授权中 + 运行中），按授权先后。 */
  listOpen(): LiveDeploymentGrant[] {
    return this.ctx.storage.sql
      .exec<GrantRow>(
        `SELECT ${COLUMNS} FROM te_live_deployments WHERE status != 'retired' ORDER BY granted_at, rowid`,
      )
      .toArray()
      .map(toGrant);
  }

  private one(sql: string, value: string): LiveDeploymentGrant | null {
    const [row] = this.ctx.storage.sql.exec<GrantRow>(sql, value).toArray();
    return row === undefined ? null : toGrant(row);
  }
}

function toGrant(row: GrantRow): LiveDeploymentGrant {
  return {
    grantId: row.grant_id,
    deploymentId: row.deployment_id,
    network: row.network,
    coin: row.coin,
    scriptVersion: row.script_version,
    status: row.status,
    grantedAt: row.granted_at,
    expiresAt: row.expires_at,
    boundAt: row.bound_at,
    retiredAt: row.retired_at,
    retireReason: row.retire_reason,
  };
}
