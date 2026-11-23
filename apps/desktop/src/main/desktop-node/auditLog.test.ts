import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { AuditRecord } from "../../shared/executorChannel";
import { createDesktopAuditLog, DESKTOP_AUDIT_RETENTION_MS } from "./auditLog";

// 本机审计日志（SIGLA-2260，规格 §9，ADR-0271 §3）：滚动 90 天、JSON Lines 导出、清空；坏行不挡查看。

const dirs: string[] = [];

function setup(clock: { now: number }) {
  const dir = mkdtempSync(join(tmpdir(), "sigla-audit-"));
  dirs.push(dir);
  const file = join(dir, "desktop-audit.log");
  const log = createDesktopAuditLog({ file, now: () => new Date(clock.now) });
  return { file, log };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function record(at: string, outcome: string): AuditRecord {
  return {
    at,
    event: "action",
    category: "browser_read",
    target: "example.com/docs",
    outcome,
    side: "desktop",
  };
}

describe("本机审计日志（ADR-0271 §3）", () => {
  it("写入后按新在前读回；导出是逐行 JSON（JSON Lines）", () => {
    const clock = { now: Date.parse("2026-11-11T00:00:00.000Z") };
    const { log } = setup(clock);
    log.append(record("2026-11-10T00:00:00.000Z", "ok"));
    log.append(record("2026-11-11T00:00:00.000Z", "blocked_protected_path"));

    expect(log.list().map((item) => item.outcome)).toEqual(["blocked_protected_path", "ok"]);
    const lines = log.exportJsonLines().trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[1]!)).toMatchObject({ outcome: "blocked_protected_path" });
  });

  it("滚动 90 天：过期的行在读取与导出里都不再出现，文件也被重写", () => {
    const clock = { now: Date.parse("2026-11-11T00:00:00.000Z") };
    const { file, log } = setup(clock);
    const stale = new Date(clock.now - DESKTOP_AUDIT_RETENTION_MS - 1_000).toISOString();
    log.append(record(stale, "old"));
    log.append(record("2026-11-10T00:00:00.000Z", "kept"));

    expect(log.list().map((item) => item.outcome)).toEqual(["kept"]);
    expect(readFileSync(file, "utf8")).not.toContain('"old"');
    expect(log.exportJsonLines()).not.toContain('"old"');
  });

  it("清空只清内容、不删文件；坏行不影响其余记录", () => {
    const clock = { now: Date.parse("2026-11-11T00:00:00.000Z") };
    const { file, log } = setup(clock);
    log.append(record("2026-11-10T00:00:00.000Z", "ok"));
    log.clear();
    expect(log.list()).toEqual([]);
    expect(readFileSync(file, "utf8")).toBe("");
  });

  it("时间读不懂的行保留（宁可多留，不误删证据）", () => {
    const clock = { now: Date.parse("2026-11-11T00:00:00.000Z") };
    const { log } = setup(clock);
    log.append({ at: "not-a-date", event: "connection", outcome: "online" });
    expect(log.list()).toHaveLength(1);
  });
});
