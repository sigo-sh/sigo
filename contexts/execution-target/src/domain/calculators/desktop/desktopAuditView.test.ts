// @vitest-environment node
// 本机审计日志读模型（SIGLA-2264，规格 §9）：原始记录 → 动作 / 结果 / 由哪端 / 按天分组。
import { describe, expect, it } from "vitest";

import { desktopAuditDays, desktopAuditEntry, type DesktopAuditRecord } from "./desktopAuditView";

function record(over: Partial<DesktopAuditRecord>): DesktopAuditRecord {
  return { at: "2026-11-12T10:40:00.000Z", event: "action", outcome: "ok", ...over };
}

describe("desktopAuditEntry", () => {
  it("浏览器读页成功：动作 + host/path + 由手机放行", () => {
    const entry = desktopAuditEntry(
      record({ category: "browser_read", target: "docs.hyperliquid.xyz/trading", side: "phone" }),
    );
    expect(entry).toMatchObject({
      action: "opened_page",
      target: "docs.hyperliquid.xyz/trading",
      outcome: { kind: "allowed", by: "phone", byName: null },
    });
  });

  it("被拒：写成「想做什么」+ 由哪端拒", () => {
    const entry = desktopAuditEntry(
      record({
        category: "write_file",
        target: "/Users/a/notes.md",
        outcome: "confirmation_denied",
        side: "desktop",
      }),
    );
    expect(entry).toMatchObject({
      action: "wanted_write_file",
      outcome: { kind: "declined", by: "desktop" },
    });
  });

  it("硬拦资金站点：动作 = blocked_finance_site，结果 blocked", () => {
    const entry = desktopAuditEntry(
      record({
        category: "browser_act",
        target: "app.hyperliquid.xyz/portfolio",
        outcome: "blocked_finance_site",
      }),
    );
    expect(entry).toMatchObject({
      action: "blocked_finance_site",
      outcome: { kind: "blocked", code: "blocked_finance_site" },
    });
  });

  it("命令：目标串带命令与 cwd", () => {
    const entry = desktopAuditEntry(
      record({ category: "run", command: "pnpm test", target: "~/code/sigla", side: "desktop" }),
    );
    expect(entry).toMatchObject({
      action: "ran_command",
      target: "pnpm test  ·  ~/code/sigla",
      outcome: { kind: "allowed", by: "desktop" },
    });
  });

  it("后台命令：启动 / 请求停止 / 结束", () => {
    expect(
      desktopAuditEntry(
        record({
          event: "background",
          outcome: "background_started",
          command: "claude -p hi",
          target: "~/code",
          side: "trusted",
        }),
      ),
    ).toMatchObject({ action: "started_background", outcome: { kind: "allowed", by: "trusted" } });
    expect(
      desktopAuditEntry(
        record({
          event: "background",
          outcome: "background_stop_requested",
          side: "phone",
        }),
      ),
    ).toMatchObject({ action: "stopped_background", outcome: { kind: "stopped", by: "phone" } });
    expect(
      desktopAuditEntry(
        record({ event: "background", outcome: "background_killed", target: "removed" }),
      ),
    ).toMatchObject({
      action: "background_killed",
      outcome: { kind: "finished", state: "killed" },
    });
  });

  it("信任 / 审批手机 / 连接 / 接入", () => {
    expect(
      desktopAuditEntry(record({ event: "trust", outcome: "on", side: "desktop" })),
    ).toMatchObject({
      action: "trust_on",
      outcome: { kind: "recorded", by: "desktop" },
    });
    expect(
      desktopAuditEntry(
        record({ event: "approver", outcome: "removed", target: "Old iPhone", side: "renderer" }),
      ),
    ).toMatchObject({
      action: "approval_phone_removed",
      target: "Old iPhone",
      outcome: { kind: "recorded", by: "remote" },
    });
    expect(desktopAuditEntry(record({ event: "connection", outcome: "offline" }))).toMatchObject({
      action: "connection_changed",
      outcome: { kind: "status", status: "offline" },
    });
    expect(desktopAuditEntry(record({ event: "enrolled", outcome: "enrolled" }))).toMatchObject({
      action: "added_computer",
    });
  });

  it("审批签名无效记事故；坏时间不出行", () => {
    expect(
      desktopAuditEntry(record({ outcome: "approval_signature_invalid", side: "phone" })),
    ).toMatchObject({
      action: "security_incident",
      outcome: { kind: "incident", code: "approval_signature_invalid" },
    });
    expect(desktopAuditEntry(record({ at: "not-a-date" }))).toBeNull();
  });
});

describe("desktopAuditDays", () => {
  it("按本地日历日分组，新的在前", () => {
    const days = desktopAuditDays([
      record({ at: "2026-11-12T02:00:00.000Z", category: "browser_read" }),
      record({ at: "2026-11-12T01:00:00.000Z", category: "read_file" }),
      record({ at: "2026-11-11T09:00:00.000Z", category: "run" }),
    ]);
    expect(days.map((day) => day.entries.length)).toEqual([2, 1]);
    expect(days[0]?.entries[0]?.action).toBe("opened_page");
    expect(days[1]?.entries[0]?.action).toBe("ran_command");
  });
});
