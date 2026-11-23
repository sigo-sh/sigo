import { isoTime } from "@sigla/do-sqlite";

import type {
  DesktopBackgroundKilledReason,
  DesktopBackgroundState,
} from "../../../../domain/value-objects/desktop/desktopBackgroundCommand";
import type { RepositoryContext } from "../context";

type CommandRow = {
  node_id: string;
  command_id: string;
  bot_id: string;
  summary: string;
  started_at: string;
  state: DesktopBackgroundState;
  exit_code: number | null;
  killed_reason: DesktopBackgroundKilledReason | null;
  ended_at: string | null;
  finished_at: string | null;
  wake_run_id: string | null;
};

const COLUMNS =
  "node_id, command_id, bot_id, summary, started_at, state, exit_code, killed_reason, ended_at, finished_at, wake_run_id";

/** DO 镜像的一条后台命令（不存输出）。 */
export interface DesktopCommandRecord {
  readonly nodeId: string;
  readonly commandId: string;
  readonly botId: string;
  readonly summary: string;
  readonly startedAt: string;
  readonly state: DesktopBackgroundState;
  readonly exitCode: number | null;
  readonly killedReason: DesktopBackgroundKilledReason | null;
  readonly endedAt: string | null;
  readonly wakeRunId: string | null;
}

/**
 * `desktop_commands`（SIGLA-2256，ADR-0277 §6 / §8）：后台命令的 DO 镜像。启动成功时插 `running`；终态只由 `finish` 写一次
 *（`finished_at IS NULL` 的单条 UPDATE），重复补交拿不到行，于是同一条只唤起一次。
 */
export class DesktopCommandRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 启动成功落镜像；同一条重复插入（结果补交）忽略。 */
  started(input: {
    readonly nodeId: string;
    readonly commandId: string;
    readonly botId: string;
    readonly summary: string;
    readonly startedAt: string;
  }): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO xt_desktop_commands (node_id, command_id, bot_id, summary, started_at, state)
       VALUES (?, ?, ?, ?, ?, 'running') ON CONFLICT (node_id, command_id) DO NOTHING`,
      input.nodeId,
      input.commandId,
      input.botId,
      input.summary,
      input.startedAt,
    );
  }

  get(nodeId: string, commandId: string): DesktopCommandRecord | null {
    const row = this.ctx.storage.sql
      .exec<CommandRow>(
        `SELECT ${COLUMNS} FROM xt_desktop_commands WHERE node_id = ? AND command_id = ?`,
        nodeId,
        commandId,
      )
      .toArray()[0];
    return row === undefined ? null : toRecord(row);
  }

  /**
   * 记终态（`command_finished` 或 DO 侧回收）：只有第一次拿得到行（`finished_at IS NULL`），回更新后的记录；镜像里没有这条
   * （启动结果没落进镜像）就没有 bot 归属，回 null、不唤起。
   */
  finish(input: {
    readonly nodeId: string;
    readonly commandId: string;
    readonly state: Exclude<DesktopBackgroundState, "running">;
    readonly exitCode: number | null;
    readonly killedReason: DesktopBackgroundKilledReason | null;
    readonly endedAt: string;
  }): DesktopCommandRecord | null {
    const row = this.ctx.storage.sql
      .exec<CommandRow>(
        `UPDATE xt_desktop_commands SET state = ?, exit_code = ?, killed_reason = ?, ended_at = ?, finished_at = ?
         WHERE node_id = ? AND command_id = ? AND finished_at IS NULL RETURNING ${COLUMNS}`,
        input.state,
        input.exitCode,
        input.state === "killed" ? (input.killedReason ?? "stopped") : null,
        input.endedAt,
        isoTime(this.ctx.now()),
        input.nodeId,
        input.commandId,
      )
      .toArray()[0];
    return row === undefined ? null : toRecord(row);
  }

  /** 唤起的 Run（没唤起不写）。 */
  setWakeRun(nodeId: string, commandId: string, runId: string): void {
    this.ctx.storage.sql.exec(
      "UPDATE xt_desktop_commands SET wake_run_id = ? WHERE node_id = ? AND command_id = ?",
      runId,
      nodeId,
      commandId,
    );
  }

  /** 某台电脑上在跑的（DO 侧回收：移除 / 父会话结束）。 */
  runningOnNode(nodeId: string): DesktopCommandRecord[] {
    return this.ctx.storage.sql
      .exec<CommandRow>(
        `SELECT ${COLUMNS} FROM xt_desktop_commands WHERE node_id = ? AND state = 'running' ORDER BY started_at`,
        nodeId,
      )
      .toArray()
      .map(toRecord);
  }

  /**
   * 三端电脑详情：在跑与 `since` 之后结束的。更早的清掉——唤起过 Run 的留着（线程里那条输入消息要靠它按非用户来源展示），
   * 只是不再列出。
   */
  listForNode(nodeId: string, since: string): DesktopCommandRecord[] {
    this.ctx.storage.sql.exec(
      "DELETE FROM xt_desktop_commands WHERE node_id = ? AND state != 'running' AND ended_at < ? AND wake_run_id IS NULL",
      nodeId,
      since,
    );
    return this.ctx.storage.sql
      .exec<CommandRow>(
        `SELECT ${COLUMNS} FROM xt_desktop_commands WHERE node_id = ? AND (state = 'running' OR ended_at >= ?)
         ORDER BY started_at DESC`,
        nodeId,
        since,
      )
      .toArray()
      .map(toRecord);
  }

  /** 唤起 Run 的第一条消息上要投影的那条（线程里按非用户来源展示）。 */
  byWakeRun(runIds: readonly string[]): DesktopCommandRecord[] {
    if (runIds.length === 0) return [];
    return this.ctx.storage.sql
      .exec<CommandRow>(
        `SELECT ${COLUMNS} FROM xt_desktop_commands WHERE wake_run_id IN (${runIds.map(() => "?").join(",")})`,
        ...runIds,
      )
      .toArray()
      .map(toRecord);
  }

  /** 本 bot 起的这条在哪台电脑上（读 / 停没传 `node` 时按它定电脑）。 */
  findForBot(botId: string, commandId: string): DesktopCommandRecord | null {
    const row = this.ctx.storage.sql
      .exec<CommandRow>(
        `SELECT ${COLUMNS} FROM xt_desktop_commands WHERE bot_id = ? AND command_id = ? ORDER BY started_at DESC LIMIT 1`,
        botId,
        commandId,
      )
      .toArray()[0];
    return row === undefined ? null : toRecord(row);
  }
}

function toRecord(row: CommandRow): DesktopCommandRecord {
  return {
    nodeId: row.node_id,
    commandId: row.command_id,
    botId: row.bot_id,
    summary: row.summary,
    startedAt: row.started_at,
    state: row.state,
    exitCode: row.exit_code,
    killedReason: row.killed_reason,
    endedAt: row.ended_at,
    wakeRunId: row.wake_run_id,
  };
}
