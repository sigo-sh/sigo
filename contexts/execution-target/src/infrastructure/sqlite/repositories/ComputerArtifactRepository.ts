import { isoTime } from "@sigla/do-sqlite";

import type { RepositoryContext } from "./context";

/** 一份已导出到 R2 的产物（SIGLA-2203，ADR-0257 §8）。 */
export interface ComputerArtifact {
  readonly artifactId: string;
  readonly botId: string;
  readonly runId: string;
  /** R2 对象键（`computerArtifactKey(ownerId, artifactId)`）。 */
  readonly r2Key: string;
  /** 线程里显示的名字（`title` 优先）。 */
  readonly name: string;
  /** 下载时的文件名（svg 栅格化后是 `.png`）。 */
  readonly fileName: string;
  readonly mime: string;
  readonly sizeBytes: number;
  readonly createdAt: string;
}

export interface AddComputerArtifactInput {
  readonly artifactId: string;
  readonly botId: string;
  readonly runId: string;
  readonly r2Key: string;
  readonly name: string;
  readonly fileName: string;
  readonly mime: string;
  readonly sizeBytes: number;
}

type ArtifactRow = {
  artifact_id: string;
  bot_id: string;
  run_id: string;
  r2_key: string;
  name: string;
  file_name: string;
  mime: string;
  size_bytes: number;
  created_at: string;
};

const ARTIFACT_COLUMNS =
  "artifact_id, bot_id, run_id, r2_key, name, file_name, mime, size_bytes, created_at";

/**
 * `computer_artifacts`（SIGLA-2203）：产物元数据。字节在 R2，这里只记「哪条线程的哪个文件、键是什么」；删 bot 时行随外键级联删，
 * 对象由 `BotOwner.deleteBot` 一并删（R2 不在 SQL 事务里）。
 */
export class ComputerArtifactRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  add(input: AddComputerArtifactInput): ComputerArtifact {
    const createdAt = isoTime(this.ctx.now());
    this.ctx.storage.sql.exec(
      `INSERT INTO xt_computer_artifacts (artifact_id, bot_id, run_id, r2_key, name, file_name, mime, size_bytes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      input.artifactId,
      input.botId,
      input.runId,
      input.r2Key,
      input.name,
      input.fileName,
      input.mime,
      input.sizeBytes,
      createdAt,
    );
    return { ...input, createdAt };
  }

  /** 一个 Run 已导出几个（判「每 Run ≤ 10 个」）。 */
  countByRun(runId: string): number {
    const [row] = this.ctx.storage.sql
      .exec<{ count: number }>(
        "SELECT COUNT(*) AS count FROM xt_computer_artifacts WHERE run_id = ?",
        runId,
      )
      .toArray();
    return row?.count ?? 0;
  }

  /** 某个 bot 的产物（下载按 `artifactId` 取；bot 不匹配即 null，防跨 bot 越权）。 */
  get(botId: string, artifactId: string): ComputerArtifact | null {
    const [row] = this.ctx.storage.sql
      .exec<ArtifactRow>(
        `SELECT ${ARTIFACT_COLUMNS} FROM xt_computer_artifacts WHERE bot_id = ? AND artifact_id = ?`,
        botId,
        artifactId,
      )
      .toArray();
    return row === undefined ? null : toArtifact(row);
  }

  /** 某个 bot 全部产物的 R2 键（删 bot 时删对象用；行随后由 {@link deleteForBot} 删）。 */
  r2KeysOfBot(botId: string): string[] {
    return this.ctx.storage.sql
      .exec<{ r2_key: string }>("SELECT r2_key FROM xt_computer_artifacts WHERE bot_id = ?", botId)
      .toArray()
      .map((row) => row.r2_key);
  }

  /**
   * 删 bot 时删它的产物行（R2 对象另由调用方按 {@link r2KeysOfBot} 删）。行原随 `bot_id` 外键级联删；表改归本命名空间后不挂跨命名空间
   * 外键，由组合根在删 bot 行的同一同步段里显式调（SIG-140）。
   */
  deleteForBot(botId: string): void {
    this.ctx.storage.sql.exec("DELETE FROM xt_computer_artifacts WHERE bot_id = ?", botId);
  }
}

function toArtifact(row: ArtifactRow): ComputerArtifact {
  return {
    artifactId: row.artifact_id,
    botId: row.bot_id,
    runId: row.run_id,
    r2Key: row.r2_key,
    name: row.name,
    fileName: row.file_name,
    mime: row.mime,
    sizeBytes: row.size_bytes,
    createdAt: row.created_at,
  };
}
