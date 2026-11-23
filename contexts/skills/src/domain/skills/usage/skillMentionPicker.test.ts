import { describe, expect, it } from "vitest";

import type { OfficialSkillEntry, SkillSummary } from "../skillProtocol";
import { botConnectorGrantsOfViews, mentionableSkillsOf } from "./skillMentionPicker";

function skill(over: Partial<SkillSummary> & Pick<SkillSummary, "skillId" | "name">): SkillSummary {
  return {
    title: null,
    description: "d",
    enabled: true,
    locked: false,
    invocation: "model_and_owner",
    scope: { mode: "all_bots" },
    requiredConnections: [],
    trust: "trusted",
    origin: "owner_edit",
    catalogDescription: null,
    currentVersion: 3,
    lastLoadedAt: null,
    createdAt: "",
    updatedAt: "",
    ...over,
  };
}

describe("mentionableSkillsOf", () => {
  const grants = botConnectorGrantsOfViews(
    [
      {
        connectorId: "gmail",
        status: "active",
        grants: [{ botId: "b1", level: "read" }],
      },
      {
        connectorId: "gcal",
        status: "disconnected",
        grants: [{ botId: "b1", level: "write" }],
      },
    ],
    "b1",
  );

  it("含仅点名的；停用 / 不在可见范围的不列；需要的连接不满足的列出但 unmet 非空", () => {
    const list = mentionableSkillsOf(
      [
        skill({ skillId: "a", name: "alpha", invocation: "owner_only" }),
        skill({ skillId: "b", name: "beta", enabled: false }),
        skill({ skillId: "c", name: "gamma", scope: { mode: "bots", botIds: ["other"] } }),
        skill({
          skillId: "d",
          name: "delta",
          requiredConnections: [{ connector: "gmail", level: "write" }],
        }),
        skill({
          skillId: "e",
          name: "epsilon",
          requiredConnections: [{ connector: "gcal", level: "read" }],
        }),
        skill({
          skillId: "f",
          name: "phi",
          requiredConnections: [{ connector: "gmail", level: "read" }],
        }),
      ],
      "b1",
      grants,
      "",
    );
    expect(list.map((item) => [item.name, item.ownerOnly, item.unmet.length])).toEqual([
      ["alpha", true, 0],
      ["delta", false, 1],
      ["epsilon", false, 1],
      ["phi", false, 0],
    ]);
  });

  it("按 name / 标题筛，不区分大小写", () => {
    const list = mentionableSkillsOf(
      [
        skill({ skillId: "a", name: "alpha", title: "Morning Brief" }),
        skill({ skillId: "b", name: "beta" }),
      ],
      "b1",
      {},
      "MORN",
    );
    expect(list.map((item) => item.name)).toEqual(["alpha"]);
  });

  it("官方条目（SIGLA-2494）：启用、可见、未下线的进候选，版本 = 平台最新版、带 officialKey；停用 / 范围外 / 下线的不进", () => {
    const entry = (over: Partial<OfficialSkillEntry> & Pick<OfficialSkillEntry, "key">) => ({
      skillId: `official-${over.key}`,
      enabled: true,
      retired: false,
      invocation: "model_and_owner" as const,
      scope: { mode: "all_bots" as const },
      latestVersion: 1,
      lastLoadedAt: null,
      createdAt: "",
      updatedAt: "",
      ...over,
    });
    const list = mentionableSkillsOf([skill({ skillId: "a", name: "alpha" })], "b1", {}, "", [
      entry({ key: "risk-check", invocation: "owner_only" }),
      entry({ key: "trade-journal", enabled: false }),
      entry({ key: "morning-brief", scope: { mode: "bots", botIds: ["b2"] } }),
      entry({ key: "trade-review", retired: true }),
    ]);
    expect(list).toEqual([
      expect.objectContaining({ name: "alpha", officialKey: null }),
      expect.objectContaining({
        skillId: "official-risk-check",
        name: "risk-check",
        title: "Risk Check",
        version: 1,
        ownerOnly: true,
        unmet: [],
        officialKey: "risk-check",
      }),
    ]);
  });
});
