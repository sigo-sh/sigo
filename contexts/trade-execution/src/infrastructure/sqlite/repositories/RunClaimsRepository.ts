import { fromJson, isoTime, toJson } from "@sigla/do-sqlite";

import {
  StoredRunClaimsSchema,
  type StoredRunClaims,
} from "../../../domain/value-objects/write/writeOrigin";
import type { RepositoryContext } from "./context";

/**
 * `te_run_claims`（SIG-88，ADR-0320 §2）：调用方申报的来源 Run 收紧类事实，按 Run 存最新一份（同一 Run 的后一次调用覆盖前一次）。
 * 批准 / 执行时写管线按 Run 读回——收紧类事实只会越报越严，用最新的那份不会放宽。
 */
export class RunClaimsRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  save(runId: string, claims: StoredRunClaims): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO te_run_claims (run_id, claims_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (run_id) DO UPDATE SET claims_json = excluded.claims_json, updated_at = excluded.updated_at`,
      runId,
      toJson(StoredRunClaimsSchema.parse(claims)),
      isoTime(this.ctx.now()),
    );
  }

  get(runId: string): StoredRunClaims | null {
    const [row] = this.ctx.storage.sql
      .exec<{ claims_json: string }>(
        `SELECT claims_json FROM te_run_claims WHERE run_id = ?`,
        runId,
      )
      .toArray();
    if (row === undefined) return null;
    const parsed = StoredRunClaimsSchema.safeParse(fromJson(row.claims_json));
    return parsed.success ? parsed.data : null;
  }
}
