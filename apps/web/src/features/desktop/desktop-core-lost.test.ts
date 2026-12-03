import type { CoreLogEntry } from "@sigo/environment/contract";
import { describe, expect, test } from "vitest";

import { mergeDiagnosticLogs } from "../environment/use-local-environment.ts";
import { formatCoreLogSummary } from "./desktop-core-lost.tsx";

describe("连接日志合并与客户端壳格式化（Spec A2 / Standards H3）", () => {
  test("按时间合并 Companion 日志与桌面主进程 Companion/TerminalHost 诊断日志", () => {
    const companionEntries: CoreLogEntry[] = [
      {
        at: 1_000,
        kind: "connected",
        scope: "local_core",
        stage: "connect",
        code: "ok",
        outcome: "ok",
        detail: "/tmp/core/default.sock",
      },
      {
        at: 3_000,
        kind: "unreachable",
        scope: "local_core",
        stage: "heartbeat",
        code: "timeout",
        outcome: "failed",
        attempt: 2,
        detail: "/tmp/core/default.sock",
      },
    ];
    const processEntries: CoreLogEntry[] = [
      {
        at: 2_000,
        kind: "reconnecting",
        scope: "terminal_host",
        stage: "close",
        code: "host_disconnected",
        outcome: "reconnecting",
        attempt: 1,
        detail: "terminal_host",
      },
      {
        at: 2_500,
        kind: "reconnecting",
        scope: "companion",
        stage: "close",
        code: "companion_exited",
        outcome: "reconnecting",
        attempt: 1,
        detail: "companion",
      },
    ];

    const merged = mergeDiagnosticLogs(companionEntries, processEntries);
    expect(merged.map((e) => [e.at, e.scope])).toEqual([
      [1_000, "local_core"],
      [2_000, "terminal_host"],
      [2_500, "companion"],
      [3_000, "local_core"],
    ]);
    expect(formatCoreLogSummary(merged[1]!)).toBe("终端 Host 断流 · 第 1 次重试");
    expect(formatCoreLogSummary(merged[2]!)).toBe("Companion 退出 · 第 1 次重试");
    expect(formatCoreLogSummary(merged[3]!)).toBe("/tmp/core/default.sock · 超时 · 第 2 次重试");
  });
});
