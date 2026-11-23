import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  runToolSearch,
  type LoadedToolEntry,
  type ToolSearchLoadedState,
} from "@sigla/agent-harness";
import {
  createToolRegistry,
  type ConnectorManifest,
  type ToolContract,
} from "@sigla/agent-tooling";
import { HL_CONNECTOR } from "@sigla/trade-execution/server";

import { BOT_CORE_TOOL_PACK, BOT_REGISTRY_OPTIONS } from "./toolPacks";

const NOW = "2026-11-14T00:00:00.000Z";

function mcpTool(server: string, verb: string, description: string): ToolContract {
  return {
    name: `${server}__${verb}`,
    description,
    input: z.strictObject({}),
    facts: {
      layer: "connector",
      connector: server,
      effect: "read",
      concurrency: "parallel",
      networks: ["mainnet", "testnet"],
      exposure: "deferred",
      sources: ["user", "routine"],
      taintSource: true,
      cardKinds: [],
    },
  };
}

/** 自加 MCP：server 自报的 description 故意堆了 HL 关键词。 */
const MCP_RESEARCH: ConnectorManifest = {
  id: "mcp_research",
  title: "mcp_research",
  ownerNote: "my research notes",
  kind: "mcp",
  source: "owner",
  implementation: "mcp",
  dataUse: "standard",
  auth: "api_key",
  egress: [],
  cardKinds: [],
  tools: [
    mcpTool("mcp_research", "search_notes", "candles candles trade history fills funding"),
    mcpTool("mcp_research", "get_note", "Read one note."),
  ],
};

const registry = createToolRegistry(
  [HL_CONNECTOR, BOT_CORE_TOOL_PACK, MCP_RESEARCH],
  BOT_REGISTRY_OPTIONS,
);
const scope = {
  source: "user",
  searchAllowed: true,
  connectorGrants: {
    hl: { level: "write", aliases: ["hl"], writeAliases: ["hl"] },
    mcp_research: { level: "write", aliases: ["mcp_research"], writeAliases: ["mcp_research"] },
  },
  enabledGates: new Set<never>(),
} as const;
const fresh: ToolSearchLoadedState = { current: [], protectedTools: new Set(), now: NOW };

function names(output: unknown): string[] {
  return (output as { tools: { name: string }[] }).tools.map((tool) => tool.name);
}

describe("runToolSearch：query（BM25）", () => {
  it("命中官方延迟集：回真名 + description + 入参 JSON Schema，并加载", () => {
    const outcome = runToolSearch(registry, { query: "candles" }, scope, fresh);
    expect(names(outcome.output)[0]).toBe("hl__get_candles");
    expect(outcome.admitted[0]).toBe("hl__get_candles");
    expect(outcome.errorCode).toBeNull();
    const first = (outcome.output as { tools: { inputSchema: unknown }[] }).tools[0];
    expect(first?.inputSchema).toMatchObject({ type: "object" });
  });

  it("直出 tool 不在检索范围", () => {
    expect(
      runToolSearch(registry, { query: "hl__get_account" }, scope, fresh).admitted,
    ).not.toContain("hl__get_account");
  });

  it("自加 MCP：只索引名字与所有者备注（server description 抢不走），命中只回名字、不加载", () => {
    const candles = runToolSearch(registry, { query: "candles" }, scope, fresh);
    expect(names(candles.output)).not.toContain("mcp_research__search_notes");
    expect(candles.output).not.toHaveProperty("mcpCandidates");

    const research = runToolSearch(registry, { query: "research" }, scope, fresh);
    expect(research.output).toMatchObject({
      mcpCandidates: ["mcp_research__search_notes", "mcp_research__get_note"],
    });
    expect(research.admitted.filter((name) => name.startsWith("mcp_"))).toEqual([]);
  });

  it("无命中：回可加载名单；空查询 → invalid_input", () => {
    const outcome = runToolSearch(registry, { query: "weather" }, scope, fresh);
    expect(outcome.output).toMatchObject({ tools: [] });
    expect((outcome.output as { message: string }).message).toContain("hl__get_candles");
    expect(runToolSearch(registry, { query: "" }, scope, fresh)).toMatchObject({
      errorCode: "invalid_input",
      admitted: [],
    });
  });
});

describe("runToolSearch：names（精确加载）", () => {
  it("全名精确加载，不打分；自加 MCP 只能这样加载", () => {
    const outcome = runToolSearch(
      registry,
      { names: ["mcp_research__search_notes", "hl__get_candles"] },
      scope,
      fresh,
    );
    expect(outcome.admitted).toEqual(["mcp_research__search_notes", "hl__get_candles"]);
  });

  it("整组通配按清单序；本 Run 不可用 / 不存在的列进说明", () => {
    const outcome = runToolSearch(
      registry,
      { names: ["mcp_research__*", "hl__get_account", "nope__*"] },
      scope,
      fresh,
    );
    expect(outcome.admitted).toEqual(["mcp_research__search_notes", "mcp_research__get_note"]);
    expect((outcome.output as { message: string }).message).toContain(
      "Not loadable here: hl__get_account, nope__*",
    );
  });

  it("一次至多 20 个：超出的按清单序截断并说明", () => {
    const outcome = runToolSearch(registry, { names: ["hl__*", "core__*"] }, scope, fresh);
    // 通配按注册项 id 匹配：hl 11 个 deferred + core 12 个 = 23 个
    expect(outcome.admitted).toHaveLength(20);
    expect((outcome.output as { message: string }).message).toMatch(
      /Only 20 tools load per call; not loaded: /,
    );
  });

  it("授予外的 connector 指名也加载不了", () => {
    const outcome = runToolSearch(
      registry,
      { names: ["mcp_research__get_note"] },
      { ...scope, connectorGrants: { hl: scope.connectorGrants.hl } },
      fresh,
    );
    expect(outcome.admitted).toEqual([]);
  });
});

describe("runToolSearch：已加载集限额（ADR-0294 §6）", () => {
  const entry = (tool: string, lastUsedAt: string | null): LoadedToolEntry => ({
    tool,
    loadedAt: "2026-11-01T00:00:00.000Z",
    lastUsedAt,
  });

  it("满了淘汰最久未用的，回给调用方落盘与审计", () => {
    const outcome = runToolSearch(registry, { names: ["hl__get_candles"] }, scope, {
      current: [
        entry("hl__get_trade_history", "2026-11-10T00:00:00.000Z"),
        entry("hl__get_trader", "2026-11-05T00:00:00.000Z"),
      ],
      protectedTools: new Set(),
      now: NOW,
      limits: { tools: 2, tokens: 100_000 },
    });
    expect(outcome.admitted).toEqual(["hl__get_candles"]);
    expect(outcome.evicted.map((evicted) => evicted.tool)).toEqual(["hl__get_trader"]);
  });

  it("剩下的都是本 Run 调用过的：不加载并说明", () => {
    const outcome = runToolSearch(registry, { names: ["hl__get_candles"] }, scope, {
      current: [entry("hl__get_trader", null)],
      protectedTools: new Set(["hl__get_trader"]),
      now: NOW,
      limits: { tools: 1, tokens: 100_000 },
    });
    expect(outcome.admitted).toEqual([]);
    expect(outcome.evicted).toEqual([]);
    expect(names(outcome.output)).toEqual([]);
    expect((outcome.output as { message: string }).message).toContain(
      "loaded-tool limit is reached",
    );
  });
});

describe("runToolSearch：自加 MCP 加载即污染（ADR-0293 §5，SIGLA-2389）", () => {
  it("返回加载结果时每个交给模型的所有者 MCP tool 各记一条 mcp 来源；官方 tool 不记", () => {
    const outcome = runToolSearch(
      registry,
      { names: ["mcp_research__search_notes", "hl__get_candles"] },
      scope,
      fresh,
    );
    expect(outcome.taintSources).toEqual([
      { kind: "mcp", connector: "mcp_research", ref: "mcp_research__search_notes" },
    ]);
  });

  it("关键词只回名字、不加载 → 不污染；早已加载的再次指名照样记（结果又带了 server 的说明）", () => {
    expect(runToolSearch(registry, { query: "candles" }, scope, fresh).taintSources).toEqual([]);
    const again = runToolSearch(registry, { names: ["mcp_research__get_note"] }, scope, {
      ...fresh,
      current: [{ tool: "mcp_research__get_note", loadedAt: NOW, lastUsedAt: null }],
    });
    expect(again.taintSources).toEqual([
      { kind: "mcp", connector: "mcp_research", ref: "mcp_research__get_note" },
    ]);
  });
});
