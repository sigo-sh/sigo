import type { CoreLogEntry } from "@sigo/environment/contract";

// 桌面主进程结构化诊断日志（SIGO-255 Spec A2）：
// 记录 Companion 退出/重启/恢复 与 TerminalHost 断流/重启/耗尽/恢复；
// 严格字段白名单，不记录凭据、终端内容或用户输入字节。

const MAX_ENTRIES = 200;

export type CompanionDiagnosticEvent =
  | { readonly kind: "exited"; readonly exitCode: number; readonly attempt: number }
  | { readonly kind: "holder_exited" }
  | { readonly kind: "running"; readonly attempt: number; readonly recovered: boolean };

export type TerminalHostDiagnosticEvent =
  | {
      readonly kind: "exited";
      readonly exitCode: number;
      readonly attempt: number;
      readonly stopped: boolean;
    }
  | { readonly kind: "running"; readonly attempt: number; readonly recovered: boolean };

function normalizeExitCode(exitCode: number): string {
  if (!Number.isFinite(exitCode)) return "exited";
  const rounded = Math.trunc(exitCode);
  return rounded === 0 ? "exited" : `exit_${Math.abs(rounded)}`;
}

export class DesktopProcessLog {
  readonly #entries: CoreLogEntry[] = [];
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  recordCompanion(event: CompanionDiagnosticEvent): void {
    if (event.kind === "exited") {
      this.#push({
        at: this.#now(),
        kind: "reconnecting",
        detail: "companion",
        scope: "companion",
        stage: "close",
        code: event.exitCode === 0 ? "companion_exited" : normalizeExitCode(event.exitCode),
        outcome: "reconnecting",
        attempt: Math.max(0, Math.round(event.attempt)),
      });
      return;
    }
    if (event.kind === "holder_exited") {
      this.#push({
        at: this.#now(),
        kind: "reconnecting",
        detail: "companion",
        scope: "companion",
        stage: "close",
        code: "holder_exited",
        outcome: "reconnecting",
      });
      return;
    }
    if (event.recovered) {
      this.#push({
        at: this.#now(),
        kind: "connected",
        detail: "companion",
        scope: "companion",
        stage: "connect",
        code: "ok",
        outcome: "recovered",
        ...(event.attempt > 0 && { attempt: Math.round(event.attempt) }),
      });
    }
  }

  recordTerminalHost(event: TerminalHostDiagnosticEvent): void {
    if (event.kind === "exited") {
      if (event.stopped) {
        this.#push({
          at: this.#now(),
          kind: "unreachable",
          detail: "terminal_host",
          scope: "terminal_host",
          stage: "close",
          code: "restart_exhausted",
          outcome: "failed",
          attempt: Math.max(0, Math.round(event.attempt)),
        });
        return;
      }
      this.#push({
        at: this.#now(),
        kind: "reconnecting",
        detail: "terminal_host",
        scope: "terminal_host",
        stage: "close",
        code: event.exitCode === 0 ? "host_disconnected" : normalizeExitCode(event.exitCode),
        outcome: "reconnecting",
        attempt: Math.max(0, Math.round(event.attempt)),
      });
      return;
    }
    if (event.recovered) {
      this.#push({
        at: this.#now(),
        kind: "connected",
        detail: "terminal_host",
        scope: "terminal_host",
        stage: "connect",
        code: "ok",
        outcome: "recovered",
        ...(event.attempt > 0 && { attempt: Math.round(event.attempt) }),
      });
    }
  }

  entries(): CoreLogEntry[] {
    return [...this.#entries];
  }

  #push(entry: CoreLogEntry): void {
    this.#entries.push(entry);
    if (this.#entries.length > MAX_ENTRIES) {
      this.#entries.splice(0, this.#entries.length - MAX_ENTRIES);
    }
  }
}
