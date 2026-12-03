import { coreLogEntrySchema } from "@sigo/environment/contract";
import { describe, expect, it, vi } from "vitest";

import { DesktopProcessLog } from "../src/process-log.ts";
import {
  TERMINAL_HOST_RESTART,
  TerminalHostSupervisor,
  type TerminalHostChild,
} from "../src/terminal-host-supervisor.ts";

interface FakeChild extends TerminalHostChild<string, string> {
  spawn(): void;
  exit(code: number): void;
}

describe("DesktopProcessLog 结构化诊断日志（Spec A2）", () => {
  it("记录 Companion 退出、外部持有者退出与重启恢复，且所有条目符合 coreLogEntrySchema 并脱敏", () => {
    let now = 1_700_000_000_000;
    const log = new DesktopProcessLog(() => (now += 100));

    // 首次正常启动不刷冗余记录
    log.recordCompanion({ kind: "running", attempt: 0, recovered: false });
    expect(log.entries()).toHaveLength(0);

    log.recordCompanion({ kind: "exited", exitCode: 137, attempt: 1 });
    log.recordCompanion({ kind: "running", attempt: 1, recovered: true });
    log.recordCompanion({ kind: "holder_exited" });
    log.recordCompanion({ kind: "running", attempt: 0, recovered: true });

    const entries = log.entries();
    expect(entries).toHaveLength(4);
    for (const entry of entries) {
      expect(coreLogEntrySchema.safeParse(entry).success).toBe(true);
    }
    expect(entries[0]).toMatchObject({
      scope: "companion",
      kind: "reconnecting",
      stage: "close",
      code: "exit_137",
      outcome: "reconnecting",
      attempt: 1,
    });
    expect(entries[1]).toMatchObject({
      scope: "companion",
      kind: "connected",
      stage: "connect",
      code: "ok",
      outcome: "recovered",
      attempt: 1,
    });
    expect(entries[2]).toMatchObject({
      scope: "companion",
      kind: "reconnecting",
      stage: "close",
      code: "holder_exited",
      outcome: "reconnecting",
    });
    expect(entries[3]).toMatchObject({
      scope: "companion",
      kind: "connected",
      outcome: "recovered",
    });
  });

  it("与 TerminalHostSupervisor 联动记录 Host 断流、退避重启、恢复及重启耗尽停止", () => {
    vi.useFakeTimers();
    let wall = 1_700_000_100_000;
    const log = new DesktopProcessLog(() => (wall += 50));
    const children: FakeChild[] = [];
    const alive = new Set<string>(["win-1"]);

    const supervisor = new TerminalHostSupervisor<string, string>({
      fork() {
        const spawns: (() => void)[] = [];
        const exits: ((code: number) => void)[] = [];
        const child: FakeChild = {
          connect: () => {},
          kill: () => child.exit(0),
          onSpawn: (fn) => spawns.push(fn),
          onExit: (fn) => exits.push(fn),
          spawn: () => spawns.forEach((fn) => fn()),
          exit: (code) => exits.forEach((fn) => fn(code)),
        };
        children.push(child);
        return child;
      },
      channel: () => ({ host: "h", renderer: "r" }),
      deliver: () => {},
      alive: (target) => alive.has(target),
      now: () => wall,
      wallNow: () => wall,
      baseDelayMs: 200,
      onDiagnostic: (event) => log.recordTerminalHost(event),
      log: () => {},
    });

    supervisor.connect("win-1");
    children[0]!.spawn();
    expect(log.entries()).toHaveLength(0);

    // 一次意外退出后退避重启并恢复
    children[0]!.exit(9);
    vi.advanceTimersByTime(200);
    children[1]!.spawn();

    expect(log.entries().slice(0, 2)).toMatchObject([
      {
        scope: "terminal_host",
        kind: "reconnecting",
        stage: "close",
        code: "exit_9",
        outcome: "reconnecting",
        attempt: 1,
      },
      {
        scope: "terminal_host",
        kind: "connected",
        stage: "connect",
        code: "ok",
        outcome: "recovered",
        attempt: 1,
      },
    ]);

    // 连续崩溃耗尽 maxAttempts 后记录 restart_exhausted 失败
    for (let i = 1; i < TERMINAL_HOST_RESTART.maxAttempts; i += 1) {
      children.at(-1)!.exit(1);
      vi.advanceTimersByTime(10_000);
      children.at(-1)!.spawn();
    }
    children.at(-1)!.exit(1);

    const last = log.entries().at(-1);
    expect(last).toMatchObject({
      scope: "terminal_host",
      kind: "unreachable",
      stage: "close",
      code: "restart_exhausted",
      outcome: "failed",
      attempt: TERMINAL_HOST_RESTART.maxAttempts,
    });
    for (const entry of log.entries()) {
      expect(coreLogEntrySchema.safeParse(entry).success).toBe(true);
    }
    vi.useRealTimers();
  });
});
