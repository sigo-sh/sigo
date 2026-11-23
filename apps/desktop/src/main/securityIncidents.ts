/**
 * 桌面壳安全事故（ADR-0271 / ADR-0273 §5 / ADR-0277 §11）：每条记一行本机日志，并进「待上报」队列。
 * 上报由执行器做（SIGLA-2248）：连上 DO 后经 `pending_incidents` 帧补报，main 收到回执后 `clearReported`。
 *
 * 文件形状：`{ version: 1, pending: [{ signal, at, detail }] }`。detail 零内容（不含路径以外的用户数据、不含密钥）。
 */

export type SecurityIncidentSignal = "debug_launch_rejected" | "safe_storage_tampered";

export type SecurityIncident = {
  readonly signal: SecurityIncidentSignal;
  /** ISO 8601。 */
  readonly at: string;
  readonly detail: Readonly<Record<string, unknown>>;
};

export interface SecurityIncidentLog {
  record(signal: SecurityIncidentSignal, detail: Record<string, unknown>): void;
  /** 待上报的（只给信号与时间：detail 留在本机日志，不上报）。 */
  pending(): { signal: SecurityIncidentSignal; at: string }[];
  /** 执行器已上报：按 `at` 清掉这几条（上报期间新记的留着）。 */
  clearReported(ats: readonly string[]): void;
}

export interface PendingIncidentFile {
  /** 文件不存在 ⇒ `null`。 */
  read(): string | null;
  /** 🔴 原子替换。 */
  write(contents: string): void;
}

function parsePending(raw: string | null): SecurityIncident[] | null {
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    const pending = (parsed as { pending?: unknown } | null)?.pending;
    return Array.isArray(pending) ? (pending as SecurityIncident[]) : null;
  } catch {
    return null;
  }
}

export function createSecurityIncidentLog({
  pendingFile,
  appendLog,
  now = () => new Date(),
}: {
  pendingFile: PendingIncidentFile;
  appendLog: (line: string) => void;
  now?: () => Date;
}): SecurityIncidentLog {
  return {
    record(signal, detail) {
      const at = now().toISOString();
      const existing = parsePending(pendingFile.read());
      // 队列坏了不能挡住这一条：丢掉坏文件、日志里留痕，事故本身照记。
      if (existing === null) appendLog(`${at} pending_queue_unreadable {}`);
      const pending = [...(existing ?? []), { signal, at, detail }];
      pendingFile.write(JSON.stringify({ version: 1, pending }));
      appendLog(`${at} ${signal} ${JSON.stringify(detail)}`);
    },
    pending() {
      return (parsePending(pendingFile.read()) ?? []).map(({ signal, at }) => ({ signal, at }));
    },
    clearReported(ats) {
      const reported = new Set(ats);
      const existing = parsePending(pendingFile.read()) ?? [];
      const rest = existing.filter((item) => !reported.has(item.at));
      if (rest.length === existing.length) return;
      pendingFile.write(JSON.stringify({ version: 1, pending: rest }));
      appendLog(
        `${now().toISOString()} incidents_reported ${JSON.stringify({ count: existing.length - rest.length })}`,
      );
    },
  };
}
