import { describe, expect, it } from "vitest";

import {
  createToolRegistry,
  type ConnectorGrants,
  type ConnectorManifest,
} from "@sigla/agent-tooling";
import {
  addConnectorCall,
  connectorProxyEligible,
  connectorProxyTools,
  GMAIL_CONNECTOR,
  GOOGLE_CALENDAR_CONNECTOR,
  GOOGLE_DRIVE_CONNECTOR,
  NOTION_CONNECTOR,
  TELEGRAM_CONNECTOR,
  unwrapForScript,
} from "@sigla/connectors/server";
import { HL_CONNECTOR } from "@sigla/trade-execution/server";

import { BOT_CORE_TOOL_PACK, BOT_REGISTRY_OPTIONS } from "./owner/toolPacks";

// 连接代理开放哪些 tool（ADR-0300 §2）：只读、本 bot 有 read 及以上授予、connector 合格（不是 hl / 自加 MCP / no_training / 计量）。

const REGISTRY = createToolRegistry(
  [
    HL_CONNECTOR,
    BOT_CORE_TOOL_PACK,
    GOOGLE_CALENDAR_CONNECTOR,
    GOOGLE_DRIVE_CONNECTOR,
    NOTION_CONNECTOR,
    TELEGRAM_CONNECTOR,
    GMAIL_CONNECTOR,
  ],
  BOT_REGISTRY_OPTIONS,
);

function grants(level: "read" | "write", ...connectors: string[]): ConnectorGrants {
  return Object.fromEntries(
    connectors.map((id) => [
      id,
      { level, aliases: ["work"], writeAliases: level === "write" ? ["work"] : [] },
    ]),
  );
}

const ALL = [
  HL_CONNECTOR,
  GOOGLE_CALENDAR_CONNECTOR,
  GOOGLE_DRIVE_CONNECTOR,
  NOTION_CONNECTOR,
  TELEGRAM_CONNECTOR,
  GMAIL_CONNECTOR,
].map((manifest) => manifest.id);

describe("connectorProxyTools", () => {
  it("全部授予到 write：只开合格 connector 的只读 tool（hl / Google 全家 / 写 tool 都不在）", () => {
    const tools = connectorProxyTools(REGISTRY, grants("write", ...ALL));
    const notionReads = NOTION_CONNECTOR.tools
      .filter((tool) => tool.facts.effect === "read")
      .map((tool) => tool.name);
    expect(notionReads.length).toBeGreaterThan(0);
    expect(tools.map((tool) => tool.tool)).toEqual(notionReads);
    for (const tool of tools) {
      expect(tool).toMatchObject({
        connector: "notion",
        title: NOTION_CONNECTOR.title,
        connections: ["work"],
      });
      expect(tool.inputSchema).toMatchObject({ type: "object" });
    }
  });

  it("没授予就没有；read 授予与 write 授予开放的集合相同", () => {
    expect(connectorProxyTools(REGISTRY, {})).toEqual([]);
    expect(
      connectorProxyTools(REGISTRY, grants("write", "hl", "google_calendar", "gmail")),
    ).toEqual([]);
    expect(connectorProxyTools(REGISTRY, grants("read", "notion"))).toEqual(
      connectorProxyTools(REGISTRY, grants("write", "notion")),
    );
  });
});

describe("connectorProxyEligible", () => {
  const base = { ...NOTION_CONNECTOR } satisfies ConnectorManifest;

  it("官方目录、标准内容、不计量的外部服务 connector 才合格", () => {
    expect(connectorProxyEligible(base)).toBe(true);
    expect(connectorProxyEligible(HL_CONNECTOR)).toBe(false);
    expect(connectorProxyEligible(GOOGLE_CALENDAR_CONNECTOR)).toBe(false);
    expect(connectorProxyEligible({ ...base, source: "owner" })).toBe(false);
    expect(connectorProxyEligible({ ...base, dataUse: "no_training" })).toBe(false);
    expect(connectorProxyEligible({ ...base, metered: true })).toBe(false);
  });
});

describe("addConnectorCall / unwrapForScript", () => {
  it("按 (tool, 连接) 保序累加", () => {
    let summary = addConnectorCall([], { tool: "a", title: "A", connection: "x", failed: false });
    summary = addConnectorCall(summary, { tool: "b", title: "A", connection: "x", failed: true });
    summary = addConnectorCall(summary, { tool: "a", title: "A", connection: "x", failed: true });
    summary = addConnectorCall(summary, { tool: "a", title: "A", connection: "y", failed: false });
    expect(summary).toEqual([
      { tool: "a", title: "A", connection: "x", count: 2, errors: 1 },
      { tool: "b", title: "A", connection: "x", count: 1, errors: 1 },
      { tool: "a", title: "A", connection: "y", count: 1, errors: 0 },
    ]);
  });

  it("深层去掉 untrusted 包装，其余原样", () => {
    const wrapped = '<<<untrusted_content id="n1">>>\nhello\n<<<end_untrusted_content id="n1">>>';
    expect(unwrapForScript({ a: [wrapped, 1, null], b: { c: wrapped }, d: true })).toEqual({
      a: ["hello", 1, null],
      b: { c: "hello" },
      d: true,
    });
  });
});
