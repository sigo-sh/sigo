import { describe, expect, it } from "vitest";

import {
  DESKTOP_AUDIT_STAGES,
  desktopActivityOf,
  desktopMirrorAuditEvents,
  desktopPendingIncidentAuditEvents,
  desktopTelemetryAuditEvents,
  desktopTelemetryMetricsOf,
} from "./desktopAudit";
import type { DesktopNodeMirror, DesktopTelemetrySignal } from "./desktopNodeProtocol";

// 桌面节点留痕与安全信号（SIGLA-2260，规格 §9，ADR-0271 §2 / §4 / §6）：只是纯函数，断言事件内容、零内容与白名单。

const MIRROR: DesktopNodeMirror = {
  enabled: true,
  trusted: false,
  approvers: [],
  capabilities: { browser: true },
};

describe("桌面节点审计 stage", () => {
  it("6 个所有者级 stage（与 bot AUDIT_STAGES 的对拍在 bot 侧）", () => {
    expect(DESKTOP_AUDIT_STAGES).toHaveLength(6);
  });
});

describe("镜像差异 → 审计", () => {
  const base = { nodeId: "n1", name: "Alice's MacBook" };

  it("第一次镜像（接入时）不写：初始状态已由入职事件记下", () => {
    expect(desktopMirrorAuditEvents({ ...base, previous: null, next: MIRROR })).toEqual([]);
  });

  it("信任打开 / 关闭都写，关闭时记哪一端", () => {
    const on = desktopMirrorAuditEvents({
      ...base,
      previous: MIRROR,
      next: { ...MIRROR, trusted: true },
    });
    expect(on).toEqual([
      {
        stage: "desktop_trust_changed",
        detail: { nodeId: "n1", name: "Alice's MacBook", on: true, source: "node_reported" },
      },
    ]);
    const off = desktopMirrorAuditEvents({
      ...base,
      previous: { ...MIRROR, trusted: true },
      next: MIRROR,
      trustOffByRemote: true,
    });
    expect(off[0]?.detail).toMatchObject({ on: false, by: "remote", source: "node_reported" });
    const local = desktopMirrorAuditEvents({
      ...base,
      previous: { ...MIRROR, trusted: true },
      next: MIRROR,
    });
    expect(local[0]?.detail["by"]).toBeUndefined();
  });

  it("没有变化不写；新加审批手机写一条（显示名，不带公钥）", () => {
    expect(desktopMirrorAuditEvents({ ...base, previous: MIRROR, next: MIRROR })).toEqual([]);
    const events = desktopMirrorAuditEvents({
      ...base,
      previous: MIRROR,
      next: { ...MIRROR, approvers: [{ approverId: "a1", deviceName: "iPhone" }] },
    });
    expect(events).toEqual([
      {
        stage: "desktop_approver_changed",
        detail: {
          nodeId: "n1",
          name: "Alice's MacBook",
          action: "added",
          approverId: "a1",
          deviceName: "iPhone",
          source: "node_reported",
        },
      },
    ]);
  });
});

describe("遥测 → 事故审计与零内容指标", () => {
  const signal: DesktopTelemetrySignal = {
    category: "incident",
    code: "canary_breach",
    reason: "probe_readable",
    capability: "files",
    toolCallId: "t1",
    count: 2,
  };

  it("只有事故类落审计；detail 零内容（没有路径 / host / URL / 命令 / 节点名）", () => {
    const events = desktopTelemetryAuditEvents({
      nodeId: "n1",
      appVersion: "1.0.0",
      signals: [
        signal,
        { category: "block", code: "blocked_finance_site", reason: "finance" },
        { category: "health", code: "canary_unavailable", reason: "launcher_missing" },
      ],
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      stage: "desktop_security_incident",
      detail: {
        nodeId: "n1",
        code: "canary_breach",
        appVersion: "1.0.0",
        source: "node_reported",
        reason: "probe_readable",
        capability: "files",
        toolCallId: "t1",
      },
    });
    const text = JSON.stringify(events);
    for (const forbidden of ["/Users", "https://", "binance.com", "nodeName", "command"])
      expect(text).not.toContain(forbidden);
  });

  it("待上报事故同样落审计，只认事故类", () => {
    const events = desktopPendingIncidentAuditEvents({
      nodeId: "n1",
      appVersion: "1.0.0",
      incidents: [{ code: "debug_launch_rejected" }, { code: "not_an_incident" }],
    });
    expect(events).toEqual([
      {
        stage: "desktop_security_incident",
        detail: {
          nodeId: "n1",
          code: "debug_launch_rejected",
          appVersion: "1.0.0",
          source: "node_reported",
        },
      },
    ]);
  });

  it("指标点只留白名单字段，确认结果与端分开、计数缺省 1", () => {
    const points = desktopTelemetryMetricsOf({
      signals: [
        { category: "block", code: "blocked_protected_path", capability: "files" },
        {
          category: "count",
          code: "confirmation",
          confirmation: { outcome: "allowed", side: "phone" },
          count: 7,
        },
      ],
    });
    expect(points).toEqual([
      {
        category: "block",
        code: "blocked_protected_path",
        reason: "",
        capability: "files",
        errorCode: "",
        confirmation: "",
        count: 1,
      },
      {
        category: "count",
        code: "confirmation",
        reason: "",
        capability: "",
        errorCode: "",
        confirmation: "allowed:phone",
        count: 7,
      },
    ]);
    expect(Object.keys(points[0]!).sort()).toEqual([
      "capability",
      "category",
      "code",
      "confirmation",
      "count",
      "errorCode",
      "reason",
    ]);
  });
});

describe("详情页最近活动", () => {
  it("只留 6 个桌面 stage，字段按 stage 取", () => {
    const activity = desktopActivityOf([
      {
        stage: "desktop_trust_changed",
        detail: { on: false, by: "remote" },
        at: "2026-11-11T00:00:00.000Z",
      },
      { stage: "computer_reset", detail: {}, at: "2026-11-11T00:00:00.000Z" },
      {
        stage: "desktop_security_incident",
        detail: { code: "safe_storage_tampered" },
        at: "2026-11-11T00:00:01.000Z",
      },
    ]);
    expect(activity).toEqual([
      {
        stage: "desktop_trust_changed",
        at: "2026-11-11T00:00:00.000Z",
        on: false,
        by: "remote",
        reason: null,
        action: null,
        deviceName: null,
        code: null,
      },
      {
        stage: "desktop_security_incident",
        at: "2026-11-11T00:00:01.000Z",
        on: null,
        by: null,
        reason: null,
        action: null,
        deviceName: null,
        code: "safe_storage_tampered",
      },
    ]);
  });
});
