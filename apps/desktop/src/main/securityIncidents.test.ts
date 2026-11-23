import { describe, expect, it } from "vitest";

import { createSecurityIncidentLog } from "./securityIncidents";

function setup(initialPending: string | null = null) {
  let pending = initialPending;
  const log: string[] = [];
  const incidents = createSecurityIncidentLog({
    pendingFile: { read: () => pending, write: (next) => (pending = next) },
    appendLog: (line) => log.push(line),
    now: () => new Date("2026-11-10T08:00:00.000Z"),
  });
  return { incidents, pending: () => JSON.parse(pending ?? "null") as unknown, log };
}

describe("createSecurityIncidentLog", () => {
  it("记一条事故 = 本机日志一行 + 待上报队列一条", () => {
    const { incidents, pending, log } = setup();
    incidents.record("debug_launch_rejected", { switches: ["--remote-debugging-port=9222"] });
    expect(pending()).toEqual({
      version: 1,
      pending: [
        {
          signal: "debug_launch_rejected",
          at: "2026-11-10T08:00:00.000Z",
          detail: { switches: ["--remote-debugging-port=9222"] },
        },
      ],
    });
    expect(log).toEqual([
      '2026-11-10T08:00:00.000Z debug_launch_rejected {"switches":["--remote-debugging-port=9222"]}',
    ]);
  });

  it("待上报只追加，不覆盖之前没报的", () => {
    const { incidents, pending } = setup();
    incidents.record("debug_launch_rejected", { switches: ["env:NODE_OPTIONS"] });
    incidents.record("safe_storage_tampered", { reason: "entry_missing" });
    expect((pending() as { pending: { signal: string }[] }).pending.map((p) => p.signal)).toEqual([
      "debug_launch_rejected",
      "safe_storage_tampered",
    ]);
  });

  it("队列文件坏了也照记（日志里标出丢弃了坏文件），不让自检本身失败", () => {
    const { incidents, pending, log } = setup("{not json");
    incidents.record("safe_storage_tampered", { reason: "entry_replaced" });
    expect((pending() as { pending: unknown[] }).pending).toHaveLength(1);
    expect(log[0]).toMatch(/pending_queue_unreadable/);
  });
});

describe("待上报队列的上报与清除（SIGLA-2248，ADR-0273 §5）", () => {
  const TWO = JSON.stringify({
    version: 1,
    pending: [
      {
        signal: "debug_launch_rejected",
        at: "2026-11-09T00:00:00.000Z",
        detail: { switches: ["--inspect"] },
      },
      { signal: "safe_storage_tampered", at: "2026-11-10T00:00:00.000Z", detail: {} },
    ],
  });

  it("执行器拿到的队列只有信号与时间（detail 不上报）", () => {
    const { incidents } = setup(TWO);
    expect(incidents.pending()).toEqual([
      { signal: "debug_launch_rejected", at: "2026-11-09T00:00:00.000Z" },
      { signal: "safe_storage_tampered", at: "2026-11-10T00:00:00.000Z" },
    ]);
  });

  it("上报后按 at 只清报过的那几条，并在本机日志留一行", () => {
    const { incidents, pending, log } = setup(TWO);
    incidents.clearReported(["2026-11-09T00:00:00.000Z"]);
    expect(incidents.pending()).toEqual([
      { signal: "safe_storage_tampered", at: "2026-11-10T00:00:00.000Z" },
    ]);
    incidents.clearReported(["2026-11-10T00:00:00.000Z"]);
    expect(pending()).toEqual({ version: 1, pending: [] });
    expect(log).toEqual([
      '2026-11-10T08:00:00.000Z incidents_reported {"count":1}',
      '2026-11-10T08:00:00.000Z incidents_reported {"count":1}',
    ]);
  });

  it("队列坏了：pending 回空，不抛", () => {
    const { incidents } = setup("{not json");
    expect(incidents.pending()).toEqual([]);
  });
});
