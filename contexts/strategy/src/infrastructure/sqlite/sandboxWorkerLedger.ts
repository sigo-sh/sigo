import { bucketStart } from "../../domain/archive/aggregation";
import type { SqlExecutor } from "./sqlStorage";

// 沙箱 Worker 的日账本（SIGLA-1886，spec §9「每天用到的不同 Dynamic Worker 数」）：Dynamic Workers 按「每天用到的不同 Worker」
// 计费（https://developers.cloudflare.com/dynamic-workers/pricing/），沙箱包 id 只含本所有者的版本，所以各所有者 DO 按天去重、
// 第一次用到时记一条指标，全局按天求和就是不同 Worker 数。记在 `owner_state` 的一行里（JSON：当天 UTC 0 点 + 用过的包 id），换天清空。

const KEY = "sandbox_workers_day";

interface LedgerValue {
  readonly day: number;
  readonly ids: readonly string[];
}

function parse(value: string | undefined): LedgerValue | null {
  if (value === undefined) return null;
  try {
    const parsed = JSON.parse(value) as Partial<LedgerValue>;
    return typeof parsed.day === "number" && Array.isArray(parsed.ids)
      ? { day: parsed.day, ids: parsed.ids.filter((id) => typeof id === "string") }
      : null;
  } catch {
    return null;
  }
}

export interface SandboxWorkerLedger {
  /** `at` 所在的 UTC 日第一次用到这个包 → true（并记下）；当天用过 → false。 */
  firstUseToday(bundleId: string, at: number): boolean;
}

export function createSqliteSandboxWorkerLedger(sql: SqlExecutor): SandboxWorkerLedger {
  return {
    firstUseToday(bundleId, at) {
      const day = bucketStart(at, "1d");
      const [row] = sql
        .exec<{ value: string }>("SELECT value FROM owner_state WHERE key = ?", KEY)
        .toArray();
      const current = parse(row?.value);
      const ids = current?.day === day ? current.ids : [];
      if (ids.includes(bundleId)) return false;
      sql.exec(
        `INSERT INTO owner_state (key, value) VALUES (?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        KEY,
        JSON.stringify({ day, ids: [...ids, bundleId] } satisfies LedgerValue),
      );
      return true;
    },
  };
}
