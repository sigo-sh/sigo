import { isoTime } from "@sigla/do-sqlite";

import type { DesktopActionState } from "../../../../domain/value-objects/desktop/desktopActionLedger";
import type { RepositoryContext } from "../context";

type ActionRow = {
  action_id: string;
  node_id: string;
  tool_call_id: string;
  action_hash: string;
  state: DesktopActionState;
  source: string;
  created_at: string;
  settled_at: string | null;
};

const COLUMNS =
  "action_id, node_id, tool_call_id, action_hash, state, source, created_at, settled_at";

/**
 * `desktop_actions`（SIGLA-2246，规格 §2「执行账本」）：关联 id = 账本 key，断线不重发、结果补交，节点移除时落 `unresolved`。
 * 每台在途数按 `state = 'dispatched'` 数；结算都是单条 `UPDATE … WHERE state = 'dispatched'`，重复补交只结一次。
 */
export class DesktopActionRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 下发前落账：`dispatched`。`source` = 发起它的 Run 来源（Routine 的那条单独计入每台上限，ADR-0267 §7）。 */
  dispatch(input: {
    readonly actionId: string;
    readonly nodeId: string;
    readonly toolCallId: string;
    readonly actionHash: string;
    readonly source: string;
  }): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO xt_desktop_actions (action_id, node_id, tool_call_id, action_hash, state, source, created_at) VALUES (?, ?, ?, ?, 'dispatched', ?, ?)",
      input.actionId,
      input.nodeId,
      input.toolCallId,
      input.actionHash,
      input.source,
      isoTime(this.ctx.now()),
    );
  }

  /** 收到结果：`dispatched` → `settled`；重复补交 / 已在移除时落过 → false（不重结）。 */
  settle(actionId: string): boolean {
    return (
      this.ctx.storage.sql
        .exec<{ action_id: string }>(
          "UPDATE xt_desktop_actions SET state = 'settled', settled_at = ? WHERE action_id = ? AND state = 'dispatched' RETURNING action_id",
          isoTime(this.ctx.now()),
          actionId,
        )
        .toArray().length > 0
    );
  }

  /** 节点被移除：在途行落 `unresolved`（结果可能永远不来）。回受影响条数。 */
  unresolvedForNode(nodeId: string): number {
    return this.ctx.storage.sql
      .exec<{ action_id: string }>(
        "UPDATE xt_desktop_actions SET state = 'unresolved', settled_at = ? WHERE node_id = ? AND state = 'dispatched' RETURNING action_id",
        isoTime(this.ctx.now()),
        nodeId,
      )
      .toArray().length;
  }

  /** 单条落 `unresolved`（下发就失败：这条从来没到过节点）。 */
  unresolve(actionId: string): boolean {
    return (
      this.ctx.storage.sql
        .exec<{ action_id: string }>(
          "UPDATE xt_desktop_actions SET state = 'unresolved', settled_at = ? WHERE action_id = ? AND state = 'dispatched' RETURNING action_id",
          isoTime(this.ctx.now()),
          actionId,
        )
        .toArray().length > 0
    );
  }

  /**
   * 把超过等结果时限还挂在 `dispatched` 的行收成 `unresolved`：DO 驱逐 / 重启后内存里的等待表没了，这些行永远等不到结果，
   * 不清就会一直占着该电脑的在途名额（每台上限 2 条）。
   */
  expireDispatched(before: string): number {
    return this.ctx.storage.sql
      .exec<{ action_id: string }>(
        "UPDATE xt_desktop_actions SET state = 'unresolved', settled_at = ? WHERE state = 'dispatched' AND created_at <= ? RETURNING action_id",
        isoTime(this.ctx.now()),
        before,
      )
      .toArray().length;
  }

  /** 在途条数（每台并发上限用，规格 §6）；给了 `source` 只数该来源（Routine 每台至多 1 条，ADR-0267 §7）。 */
  countInFlight(nodeId: string, source?: string): number {
    const [row] = this.ctx.storage.sql
      .exec<{ count: number }>(
        source === undefined
          ? "SELECT count(*) AS count FROM xt_desktop_actions WHERE node_id = ? AND state = 'dispatched'"
          : "SELECT count(*) AS count FROM xt_desktop_actions WHERE node_id = ? AND state = 'dispatched' AND source = ?",
        ...(source === undefined ? [nodeId] : [nodeId, source]),
      )
      .toArray();
    return row?.count ?? 0;
  }

  get(actionId: string): {
    readonly actionId: string;
    readonly nodeId: string;
    readonly toolCallId: string;
    readonly actionHash: string;
    readonly state: DesktopActionState;
    readonly source: string;
    readonly createdAt: string;
    readonly settledAt: string | null;
  } | null {
    const [row] = this.ctx.storage.sql
      .exec<ActionRow>(`SELECT ${COLUMNS} FROM xt_desktop_actions WHERE action_id = ?`, actionId)
      .toArray();
    return row === undefined ? null : actionOf(row);
  }
}

function actionOf(row: ActionRow) {
  return {
    actionId: row.action_id,
    nodeId: row.node_id,
    toolCallId: row.tool_call_id,
    actionHash: row.action_hash,
    state: row.state,
    source: row.source,
    createdAt: row.created_at,
    settledAt: row.settled_at,
  };
}
