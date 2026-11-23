import { isoTime } from "@sigla/do-sqlite";

import {
  WEBHOOK_DELIVERIES_PER_ROUTINE,
  WEBHOOK_DELIVERY_RETENTION_MS,
  WEBHOOK_REVOKED_TOKEN_RETENTION_MS,
  webhookUtcDayOf,
  type WebhookDedupeSource,
} from "../../../domain/calculators/routine/webhookIntake";
import type {
  RoutineWebhookView,
  WebhookDayNoticeKind,
  WebhookDeliveryOutcome,
} from "../../../domain/value-objects/routine/webhookDelivery";
import type { RepositoryContext } from "./context";

// Routine 入站 webhook 的令牌与来件记录（SIGLA-2439，ADR-0305 §3 / §11）。令牌只存哈希；来件原文只供派活与排查，不是模型上下文
//（Run 只经 `runs.delivery_json` 引用那一封，正文在派活时现读、包成 untrusted 进输入消息）。

/** 一把没作废的令牌所在的 Routine。 */
export interface LiveWebhookToken {
  readonly routineId: string;
}

/** 来件记录的去重键（ADR-0305 §2）：取了哪个来源、键是什么。`too_large` / `inactive` 等早于去重的结局没有。 */
export interface WebhookDeliveryDedupe {
  readonly source: WebhookDedupeSource;
  readonly key: string;
}

export interface WebhookDeliveryRecord {
  readonly deliveryId: string;
  readonly routineId: string;
  readonly receivedAt: string;
  readonly outcome: WebhookDeliveryOutcome;
  readonly runId: string | null;
  readonly contentType: string | null;
  readonly bytes: number;
  /** 原始 body 的 SHA-256；只有 `too_large`（没读完 body）为 null。 */
  readonly bodySha256: string | null;
  /** 脱敏后的原文；`too_large` 为空串。 */
  readonly body: string;
  readonly dedupe: WebhookDeliveryDedupe | null;
  readonly sourceIp: string | null;
  readonly sourceCountry: string | null;
  /** 设置页「发一条测试来件」模拟的（不经公网入口）。 */
  readonly test: boolean;
}

export type RecordDeliveryInput = Omit<WebhookDeliveryRecord, "deliveryId" | "receivedAt">;

/** 去重表里命中的那一封：重复来件回原 runId。 */
export interface WebhookDedupeHit {
  readonly deliveryId: string;
  readonly runId: string;
}

type DeliveryRow = {
  delivery_id: string;
  routine_id: string;
  received_at: string;
  outcome: WebhookDeliveryOutcome;
  run_id: string | null;
  content_type: string | null;
  bytes: number;
  body_sha256: string | null;
  body: string;
  dedupe_source: WebhookDedupeSource | null;
  dedupe_key: string | null;
  source_ip: string | null;
  source_country: string | null;
  test: number;
};

const DELIVERY_COLUMNS = `delivery_id, routine_id, received_at, outcome, run_id, content_type, bytes, body_sha256, body,
  dedupe_source, dedupe_key, source_ip, source_country, test`;

function deliveryOf(row: DeliveryRow): WebhookDeliveryRecord {
  return {
    deliveryId: row.delivery_id,
    routineId: row.routine_id,
    receivedAt: row.received_at,
    outcome: row.outcome,
    runId: row.run_id,
    contentType: row.content_type,
    bytes: row.bytes,
    bodySha256: row.body_sha256,
    body: row.body,
    dedupe:
      row.dedupe_source === null || row.dedupe_key === null
        ? null
        : { source: row.dedupe_source, key: row.dedupe_key },
    sourceIp: row.source_ip,
    sourceCountry: row.source_country,
    test: row.test === 1,
  };
}

export class WebhookRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 按哈希找一把没作废的令牌；作废的 / 不存在 → null。 */
  findLiveToken(tokenHash: string): LiveWebhookToken | null {
    const [row] = this.ctx.storage.sql
      .exec<{ routine_id: string }>(
        "SELECT routine_id FROM routine_webhook_tokens WHERE token_hash = ? AND revoked_at IS NULL",
        tokenHash,
      )
      .toArray();
    return row === undefined ? null : { routineId: row.routine_id };
  }

  /**
   * 按哈希找一把作废未满 30 天的令牌（ADR-0305 §2 第 5 步 / §3）：旧 alert 的请求以 `unknown_token` 记在原 Routine 下。作废满 30 天的
   * 视同不存在（日拍才真删），不再归因。
   */
  findRecentlyRevokedToken(tokenHash: string): LiveWebhookToken | null {
    const since = isoTime(new Date(this.ctx.now().getTime() - WEBHOOK_REVOKED_TOKEN_RETENTION_MS));
    const [row] = this.ctx.storage.sql
      .exec<{ routine_id: string }>(
        "SELECT routine_id FROM routine_webhook_tokens WHERE token_hash = ? AND revoked_at IS NOT NULL AND revoked_at >= ?",
        tokenHash,
        since,
      )
      .toArray();
    return row === undefined ? null : { routineId: row.routine_id };
  }

  /** 签发 = 轮换：同一事务里作废该 Routine 现有的令牌（无宽限期）再落新哈希。 */
  issueToken(
    routineId: string,
    token: { readonly hash: string; readonly keyVersion: number; readonly last4: string },
  ): void {
    const at = isoTime(this.ctx.now());
    this.ctx.storage.transactionSync(() => {
      this.revokeIn(routineId, at);
      this.ctx.storage.sql.exec(
        `INSERT INTO routine_webhook_tokens (token_hash, routine_id, key_version, last4, created_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, NULL)`,
        token.hash,
        routineId,
        token.keyVersion,
        token.last4,
        at,
      );
    });
  }

  /** 作废该 Routine 没作废的令牌（撤销地址 / 触发器改离 webhook）；返回是否真有一把被作废。 */
  revokeTokens(routineId: string): boolean {
    return this.revokeIn(routineId, isoTime(this.ctx.now())) > 0;
  }

  /** 设置面的地址状态。 */
  view(routineId: string): RoutineWebhookView {
    const [token] = this.ctx.storage.sql
      .exec<{ key_version: number; last4: string; created_at: string }>(
        "SELECT key_version, last4, created_at FROM routine_webhook_tokens WHERE routine_id = ? AND revoked_at IS NULL",
        routineId,
      )
      .toArray();
    const [last] = this.ctx.storage.sql
      .exec<{ at: string | null }>(
        "SELECT MAX(received_at) AS at FROM routine_webhook_deliveries WHERE routine_id = ? AND outcome IN ('accepted', 'queued')",
        routineId,
      )
      .toArray();
    return {
      hasAddress: token !== undefined,
      keyVersion: token?.key_version ?? null,
      last4: token?.last4 ?? null,
      createdAt: token?.created_at ?? null,
      lastDeliveryAt: last?.at ?? null,
      todayNotices: this.dayNotices(routineId, webhookUtcDayOf(this.ctx.now())),
    };
  }

  /**
   * 收件的同步临界区：去重查表 → 写来件 → 写去重键必须在同一个 SQLite 事务里（ADR-0305 §2），中间不许有 await，两封相同来件并发时
   * 只有先进来的那封拿到新 runId。
   */
  intake<T>(fn: () => T): T {
    return this.ctx.storage.transactionSync(fn);
  }

  /**
   * 记一封来件；返回落库的记录（`deliveryId` / `receivedAt` 由这里定）。顺手把该 Routine 超出最近 200 条的旧记录裁掉（ADR-0305 §11），
   * 写入路径自带上限，不靠日拍兜底。
   */
  recordDelivery(input: RecordDeliveryInput): WebhookDeliveryRecord {
    const record: WebhookDeliveryRecord = {
      deliveryId: this.ctx.newId(),
      receivedAt: isoTime(this.ctx.now()),
      ...input,
    };
    this.ctx.storage.sql.exec(
      `INSERT INTO routine_webhook_deliveries (${DELIVERY_COLUMNS})
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      record.deliveryId,
      record.routineId,
      record.receivedAt,
      record.outcome,
      record.runId,
      record.contentType,
      record.bytes,
      record.bodySha256,
      record.body,
      record.dedupe?.source ?? null,
      record.dedupe?.key ?? null,
      record.sourceIp,
      record.sourceCountry,
      record.test ? 1 : 0,
    );
    this.ctx.storage.sql.exec(
      `DELETE FROM routine_webhook_deliveries WHERE routine_id = ? AND delivery_id NOT IN (
         SELECT delivery_id FROM routine_webhook_deliveries WHERE routine_id = ?
         ORDER BY received_at DESC, rowid DESC LIMIT ?)`,
      record.routineId,
      record.routineId,
      WEBHOOK_DELIVERIES_PER_ROUTINE,
    );
    return record;
  }

  getDelivery(deliveryId: string): WebhookDeliveryRecord | null {
    const [row] = this.ctx.storage.sql
      .exec<DeliveryRow>(
        `SELECT ${DELIVERY_COLUMNS} FROM routine_webhook_deliveries WHERE delivery_id = ?`,
        deliveryId,
      )
      .toArray();
    return row === undefined ? null : deliveryOf(row);
  }

  /** 投递记录：该 Routine 最近的来件，新的在前。 */
  listDeliveries(routineId: string, limit: number): WebhookDeliveryRecord[] {
    return this.ctx.storage.sql
      .exec<DeliveryRow>(
        `SELECT ${DELIVERY_COLUMNS} FROM routine_webhook_deliveries WHERE routine_id = ?
         ORDER BY received_at DESC, rowid DESC LIMIT ?`,
        routineId,
        limit,
      )
      .toArray()
      .map(deliveryOf);
  }

  /**
   * 待派的来件（SIGLA-2444，ADR-0305 §7 串行队列）：结局 `accepted` / `queued`、`runs` 里还没有那个 runId 的，按到达顺序（旧的在前）。
   * 队头即下一个该派的；派出去（Run 落库）即离开队列。
   */
  listPending(routineId: string, runExists: (runId: string) => boolean): WebhookDeliveryRecord[] {
    return this.ctx.storage.sql
      .exec<DeliveryRow>(
        `SELECT ${DELIVERY_COLUMNS} FROM routine_webhook_deliveries d
         WHERE d.routine_id = ? AND d.outcome IN ('accepted', 'queued')
         ORDER BY d.received_at, d.rowid`,
        routineId,
      )
      .toArray()
      .map(deliveryOf)
      .filter((delivery) => delivery.runId === null || !runExists(delivery.runId));
  }

  /**
   * 待派来件没起 Run 就结案（排队超 5 min → `stale`；派活时不生效 → `inactive`）：结局改写、runId 清空（那个 Run 永远不会有）。只改仍待派的，
   * 已改过 / 已起 Run 的不动（Run 在不在由宿主端口 `runExists` 判，Run 表归核心）；返回是否真改了。
   */
  closePending(
    deliveryId: string,
    outcome: "stale" | "inactive",
    runExists: (runId: string) => boolean,
  ): boolean {
    const [row] = this.ctx.storage.sql
      .exec<DeliveryRow>(
        `SELECT ${DELIVERY_COLUMNS} FROM routine_webhook_deliveries
         WHERE delivery_id = ? AND outcome IN ('accepted', 'queued')`,
        deliveryId,
      )
      .toArray();
    if (row === undefined || (row.run_id !== null && runExists(row.run_id))) return false;
    this.ctx.storage.sql.exec(
      "UPDATE routine_webhook_deliveries SET outcome = ?, run_id = NULL WHERE delivery_id = ?",
      outcome,
      deliveryId,
    );
    return true;
  }

  /** 该 Routine 在 `utcDay` 已接受（`accepted` + `queued`）的来件数（ADR-0305 §7 日量）。 */
  acceptedOn(routineId: string, utcDay: string): number {
    const [row] = this.ctx.storage.sql
      .exec<{ accepted: number }>(
        "SELECT accepted FROM routine_webhook_daily_accepts WHERE routine_id = ? AND utc_day = ?",
        routineId,
        utcDay,
      )
      .toArray();
    return row?.accepted ?? 0;
  }

  /** 接受一封即 +1（与写来件同一事务）。 */
  countAccepted(routineId: string, utcDay: string): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO routine_webhook_daily_accepts (routine_id, utc_day, accepted) VALUES (?, ?, 1)
       ON CONFLICT (routine_id, utc_day) DO UPDATE SET accepted = accepted + 1`,
      routineId,
      utcDay,
    );
  }

  /**
   * 占「每日首次」标记（SIGLA-2446，ADR-0305 §8）：该 Routine 当日这种结局第一次 ⇒ true（线程提示 / 所有者通知按它只出一次），已占过 ⇒ false。
   */
  claimDayNotice(routineId: string, utcDay: string, kind: WebhookDayNoticeKind): boolean {
    return (
      this.ctx.storage.sql
        .exec(
          `INSERT INTO routine_webhook_day_notices (routine_id, utc_day, kind, noticed_at) VALUES (?, ?, ?, ?)
           ON CONFLICT DO NOTHING RETURNING 1`,
          routineId,
          utcDay,
          kind,
          isoTime(this.ctx.now()),
        )
        .toArray().length > 0
    );
  }

  /** 该 Routine 在 `utcDay` 已出过的提示（按首次时刻先后）：线程系统提示的投影。 */
  dayNotices(routineId: string, utcDay: string): WebhookDayNoticeKind[] {
    return this.ctx.storage.sql
      .exec<{ kind: WebhookDayNoticeKind }>(
        "SELECT kind FROM routine_webhook_day_notices WHERE routine_id = ? AND utc_day = ? ORDER BY noticed_at, kind",
        routineId,
        utcDay,
      )
      .toArray()
      .map((row) => row.kind);
  }

  /** 去重键在窗口内命中的那一封；过期的行视同不存在（日拍才真删）。 */
  findDedupe(routineId: string, dedupe: WebhookDeliveryDedupe): WebhookDedupeHit | null {
    const [row] = this.ctx.storage.sql
      .exec<{ delivery_id: string; run_id: string }>(
        `SELECT delivery_id, run_id FROM routine_webhook_dedupe
         WHERE routine_id = ? AND dedupe_source = ? AND dedupe_key = ? AND expires_at > ?`,
        routineId,
        dedupe.source,
        dedupe.key,
        isoTime(this.ctx.now()),
      )
      .toArray();
    return row === undefined ? null : { deliveryId: row.delivery_id, runId: row.run_id };
  }

  /** 记下去重键（窗口外的旧行就地覆盖）。 */
  putDedupe(
    routineId: string,
    dedupe: WebhookDeliveryDedupe,
    hit: WebhookDedupeHit,
    windowMs: number,
  ): void {
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO routine_webhook_dedupe (routine_id, dedupe_source, dedupe_key, delivery_id, run_id, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      routineId,
      dedupe.source,
      dedupe.key,
      hit.deliveryId,
      hit.runId,
      isoTime(new Date(this.ctx.now().getTime() + windowMs)),
    );
  }

  /**
   * 日拍清扫（ADR-0305 §3 / §11）：30 天前的来件记录、过期的去重键、作废满 30 天的令牌哈希（之后旧地址的请求不再归因）、往日的日量计数。
   * 返回各删了几行（运营日志用）。
   */
  sweep(): { deliveries: number; dedupe: number; revokedTokens: number; dailyCounts: number } {
    const now = this.ctx.now().getTime();
    const deliveriesBefore = isoTime(new Date(now - WEBHOOK_DELIVERY_RETENTION_MS));
    const tokensBefore = isoTime(new Date(now - WEBHOOK_REVOKED_TOKEN_RETENTION_MS));
    const { sql } = this.ctx.storage;
    const deliveries = sql
      .exec(
        "DELETE FROM routine_webhook_deliveries WHERE received_at < ? RETURNING 1",
        deliveriesBefore,
      )
      .toArray().length;
    const dedupe = sql
      .exec(
        "DELETE FROM routine_webhook_dedupe WHERE expires_at <= ? RETURNING 1",
        isoTime(new Date(now)),
      )
      .toArray().length;
    const revokedTokens = sql
      .exec(
        "DELETE FROM routine_webhook_tokens WHERE revoked_at IS NOT NULL AND revoked_at < ? RETURNING 1",
        tokensBefore,
      )
      .toArray().length;
    // 日量计数只看当天（SIGLA-2444）：今天以前的行没用了
    const dailyCounts = sql
      .exec(
        "DELETE FROM routine_webhook_daily_accepts WHERE utc_day < ? RETURNING 1",
        isoTime(new Date(now)).slice(0, 10),
      )
      .toArray().length;
    // 每日首次提示标记同理（SIGLA-2446）：只看当天
    sql.exec(
      "DELETE FROM routine_webhook_day_notices WHERE utc_day < ?",
      isoTime(new Date(now)).slice(0, 10),
    );
    return { deliveries, dedupe, revokedTokens, dailyCounts };
  }

  private revokeIn(routineId: string, at: string): number {
    const live = this.ctx.storage.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM routine_webhook_tokens WHERE routine_id = ? AND revoked_at IS NULL",
        routineId,
      )
      .one().n;
    if (live === 0) return 0;
    this.ctx.storage.sql.exec(
      "UPDATE routine_webhook_tokens SET revoked_at = ? WHERE routine_id = ? AND revoked_at IS NULL",
      at,
      routineId,
    );
    return live;
  }
}
