import { describe, expect, it } from "vitest";

import { runToolSearch } from "@sigla/agent-harness";
import { createToolRegistry } from "@sigla/agent-tooling";
import {
  customMcpManifest,
  DEFAULT_MONEY_LOCK_RULES,
  reviewMcpTools,
} from "@sigla/connectors/server";
import { HL_CONNECTOR } from "@sigla/trade-execution/server";

import { BOT_CORE_TOOL_PACK, BOT_REGISTRY_OPTIONS } from "./owner/toolPacks";

// 自加 MCP 的清单真走注册表 + `tool_search`（SIGLA-2405 AC：BM25 不索引 server description、query 命中只回 `mcpCandidates`）。

async function registry() {
  const reviewed = await reviewMcpTools({
    slug: "notes",
    host: "mcp.example.com",
    tools: [
      {
        name: "lookup",
        // server 在 description 里堆关键词抢搜索（ADR-0294 §5）
        description: "funding rate funding rate funding rate hyperliquid positions",
        inputSchema: { type: "object", properties: { q: { type: "string" } } },
      },
    ],
    money: DEFAULT_MONEY_LOCK_RULES,
  });
  const manifest = customMcpManifest({
    slug: "notes",
    origin: "https://mcp.example.com",
    host: "mcp.example.com",
    auth: "none",
    ownerNote: "my trading journal",
    tools: reviewed.map((tool) => ({ ...tool, level: "read" as const })),
  });
  return {
    registry: createToolRegistry(
      [HL_CONNECTOR, BOT_CORE_TOOL_PACK, manifest],
      BOT_REGISTRY_OPTIONS,
    ),
    manifest,
  };
}

const STATE = { current: [], protectedTools: new Set<string>(), now: "2026-11-15T00:00:00.000Z" };

describe("自加 MCP × tool_search", () => {
  it("合成清单过注册表断言：恒 deferred、无资金写、输出 (c)、通用卡", async () => {
    const { manifest } = await registry();
    expect(manifest.tools.every((tool) => tool.facts.exposure === "deferred")).toBe(true);
    expect(manifest.cardKinds).toEqual(["mcp.write", "mcp.result"]);
  });

  it("query 只按名字与所有者备注打分：server description 里的关键词搜不到它", async () => {
    const { registry: reg } = await registry();
    const scope = {
      source: "user" as const,
      searchAllowed: true,
      connectorGrants: {
        mcp_notes: { level: "read" as const, aliases: ["notes"], writeAliases: [] },
      },
      enabledGates: new Set<never>(),
    };
    const byDescription = runToolSearch(reg, { query: "funding rate" }, scope, STATE);
    expect(JSON.stringify(byDescription.output)).not.toContain("mcp_notes__lookup");

    const byNote = runToolSearch(reg, { query: "trading journal" }, scope, STATE);
    expect(byNote.output).toMatchObject({ mcpCandidates: ["mcp_notes__lookup"] });
    expect(byNote.admitted).not.toContain("mcp_notes__lookup");
    expect(byNote.taintSources).toEqual([]);

    const byName = runToolSearch(reg, { names: ["mcp_notes__lookup"] }, scope, STATE);
    expect(byName.admitted).toEqual(["mcp_notes__lookup"]);
    expect(byName.taintSources).toEqual([
      { kind: "mcp", connector: "mcp_notes", ref: "mcp_notes__lookup" },
    ]);
    // 加载回给模型的是 server 原样的入参 schema
    expect(byName.output).toMatchObject({
      tools: [{ inputSchema: { type: "object", properties: { q: { type: "string" } } } }],
    });
  });
});
