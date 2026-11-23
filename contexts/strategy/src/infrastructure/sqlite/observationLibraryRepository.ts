import type { ObservationLibraryRepository } from "../../application/ports";
import type { CustomObservation } from "../../domain/entities/customObservation";
import type {
  CustomObservationInput,
  CustomObservationOutput,
} from "../../domain/structured/customObservation";
import { provenanceOf, provenanceValues, type ProvenanceRow } from "./provenanceColumns";
import type { SqlExecutor } from "./sqlStorage";

// 观察点库的 SQLite 仓储（SIG-202，迁移 v10）：所有者 DO 内一张修订表，只追加。最新修订即库里的当前版本。

interface RevisionRow extends Record<string, string | number | null>, ProvenanceRow {
  observation_id: string;
  revision: number;
  created_at: number;
  name: string;
  description: string;
  output: CustomObservationOutput;
  inputs_json: string;
  code: string;
  /** 这一条第 1 个修订的保存时刻（查询里联出来）。 */
  first_created_at: number;
}

const SELECT_REVISION = `SELECT revision_row.*, first_row.created_at AS first_created_at
  FROM custom_observation_revisions AS revision_row
  JOIN custom_observation_revisions AS first_row
    ON first_row.observation_id = revision_row.observation_id AND first_row.revision = 1`;

function observationOf(row: RevisionRow): CustomObservation {
  return {
    id: row.observation_id,
    revision: row.revision,
    name: row.name,
    description: row.description,
    output: row.output,
    inputs: JSON.parse(row.inputs_json) as CustomObservationInput[],
    code: row.code,
    createdAt: row.first_created_at,
    updatedAt: row.created_at,
    provenance: provenanceOf(row),
  };
}

export function createSqliteObservationLibraryRepository(
  sql: SqlExecutor,
): ObservationLibraryRepository {
  function get(observationId: string, revision?: number): CustomObservation | null {
    const [row] =
      revision === undefined
        ? sql
            .exec<RevisionRow>(
              `${SELECT_REVISION} WHERE revision_row.observation_id = ? ORDER BY revision_row.revision DESC LIMIT 1`,
              observationId,
            )
            .toArray()
        : sql
            .exec<RevisionRow>(
              `${SELECT_REVISION} WHERE revision_row.observation_id = ? AND revision_row.revision = ?`,
              observationId,
              revision,
            )
            .toArray();
    return row === undefined ? null : observationOf(row);
  }

  return {
    appendCustomObservation({ id, savedAt, provenance, name, description, output, inputs, code }) {
      const { next } = sql
        .exec<{ next: number }>(
          "SELECT COALESCE(MAX(revision), 0) + 1 AS next FROM custom_observation_revisions WHERE observation_id = ?",
          id,
        )
        .one();
      sql.exec(
        `INSERT INTO custom_observation_revisions (observation_id, revision, created_at, name, description, output,
           inputs_json, code, provenance_kind, bot_id, thread_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        next,
        savedAt,
        name,
        description,
        output,
        JSON.stringify(inputs),
        code,
        ...provenanceValues(provenance),
      );
      const saved = get(id, next);
      if (saved === null) throw new Error(`custom observation ${id} was not saved`);
      return saved;
    },

    getCustomObservation: get,

    listCustomObservations() {
      return sql
        .exec<RevisionRow>(
          `${SELECT_REVISION}
           WHERE revision_row.revision = (
             SELECT MAX(revision) FROM custom_observation_revisions WHERE observation_id = revision_row.observation_id)
           ORDER BY first_row.created_at, revision_row.observation_id`,
        )
        .toArray()
        .map(observationOf);
    },
  };
}
