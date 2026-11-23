import { describe, expect, it } from "vitest";

import { proposalWidensPermission } from "./permissionWidening";

// 跨 context：核心的「放宽权限」判定对 connectors 的授予提案意图（fail-closed）。
describe("proposalWidensPermission × propose_connection_grant", () => {
  it("只有 propose_connection_grant 能放宽；坏形状按放宽算（fail-closed）；其余持久变更不算", () => {
    const intent = {
      connectionId: "0b6f3a52-6f0e-4f3b-9a51-2f1f3f1f3f1f",
      connectorId: "google_calendar",
      title: "Google Calendar",
      alias: "work",
      externalAccount: "alice@corp.com",
      before: { level: "read", writeMode: "ask" },
      after: { level: "write", writeMode: "ask" },
      reason: "notes",
    };
    expect(proposalWidensPermission("propose_connection_grant", intent)).toBe(true);
    expect(proposalWidensPermission("propose_connection_grant", { junk: true })).toBe(true);
    expect(proposalWidensPermission("propose_routine", { name: "x" })).toBe(false);
    expect(proposalWidensPermission("start_live_deployment", { versionId: "v" })).toBe(true);
    expect(proposalWidensPermission("stop_live_deployment", { deploymentId: "d" })).toBe(false);
    expect(proposalWidensPermission("save_profile_entry", { op: "add" })).toBe(false);
  });
});
