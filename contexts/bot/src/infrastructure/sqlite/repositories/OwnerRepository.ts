import { isoTime } from "@sigla/do-sqlite";

import type { Owner } from "../../../domain/entities/owner";
import type { OwnerStatus } from "../../../domain/value-objects/enums";
import type { RepositoryContext } from "./context";

type OwnerRow = {
  user_id: string;
  master_address: string;
  status: OwnerStatus;
  status_changed_at: string;
  last_connected_at: string | null;
  purge_at: string | null;
  created_at: string;
};

const SELECT_OWNER = `SELECT user_id, master_address, status, status_changed_at, last_connected_at, purge_at, created_at
  FROM bot_owner WHERE id = 1`;

/** `owner` 单行（SIGLA-1648 §1.1）。DO 名 = `user_id`，故一库至多一个所有者。 */
export class OwnerRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  get(): Owner | null {
    const [row] = this.ctx.storage.sql.exec<OwnerRow>(SELECT_OWNER).toArray();
    return row ? toOwner(row) : null;
  }

  /** 首次连上时建行；已存在则原样返回。`user_id` 对不上 = DO 路由错了，直接抛。 */
  ensure(input: { readonly userId: string; readonly masterAddress: string }): Owner {
    const at = isoTime(this.ctx.now());
    this.ctx.storage.sql.exec(
      `INSERT INTO bot_owner (id, user_id, master_address, status_changed_at, created_at)
       VALUES (1, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      input.userId,
      input.masterAddress,
      at,
      at,
    );
    const owner = this.get()!;
    if (owner.userId !== input.userId) {
      throw new Error(`owner storage belongs to ${owner.userId}, not ${input.userId}`);
    }
    return owner;
  }

  /** 改所有者状态；`purgeAt` 由调用方按「非活跃 +180 天 / 回 active 置 null」给出（SIGLA-1624）。 */
  setStatus(status: OwnerStatus, purgeAt: string | null): void {
    this.ctx.storage.sql.exec(
      "UPDATE bot_owner SET status = ?, status_changed_at = ?, purge_at = ? WHERE id = 1",
      status,
      isoTime(this.ctx.now()),
      purgeAt,
    );
  }

  markConnected(): void {
    this.ctx.storage.sql.exec(
      "UPDATE bot_owner SET last_connected_at = ? WHERE id = 1",
      isoTime(this.ctx.now()),
    );
  }
}

function toOwner(row: OwnerRow): Owner {
  return {
    userId: row.user_id,
    masterAddress: row.master_address,
    status: row.status,
    statusChangedAt: row.status_changed_at,
    lastConnectedAt: row.last_connected_at,
    purgeAt: row.purge_at,
    createdAt: row.created_at,
  };
}
