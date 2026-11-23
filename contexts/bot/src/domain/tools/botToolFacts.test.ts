import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  createToolRegistry,
  type ConnectorManifest,
  type ToolContract,
  type ToolFacts,
} from "@sigla/agent-tooling";
import { fakeCorePack, fakeTool } from "@sigla/agent-tooling/testing";
import { COMPUTER_FACTS_EXTENSION, writesIntoComputer } from "@sigla/execution-target/server";

import { BOT_FACTS_EXTENSIONS, callTaintSource, policyDimensionsOf } from "./botToolFacts";

// bot 本批提供的事实扩展（ADR-0327 §3）：原注册表里按能力名写死的断言搬到这里，报错文案逐字不变。

const OPTIONS = { extensions: [...BOT_FACTS_EXTENSIONS, COMPUTER_FACTS_EXTENSION] } as const;
const tool = (name: string, facts: Partial<ToolFacts>): ToolContract => fakeTool(name, facts);
const registry = (...registrations: Parameters<typeof createToolRegistry>[0]) =>
  createToolRegistry(registrations, OPTIONS);

const HL_FACTS = { layer: "connector", connector: "hl" } as const;
const HL_MANIFEST = {
  id: "hl",
  title: "Hyperliquid",
  kind: "venue",
  source: "catalog",
  implementation: "native",
  auth: "delegation",
  egress: [],
  dataUse: "standard",
  cardKinds: [],
  policyDimensions: ["notional"],
} as const satisfies Omit<ConnectorManifest, "tools">;
const hl = (...tools: ToolContract[]): ConnectorManifest => ({ ...HL_MANIFEST, tools });
const venueWrite = (name: string, facts: Partial<ToolFacts> = {}) =>
  tool(name, {
    ...HL_FACTS,
    effect: { approval: "venue_write" },
    concurrency: "serial",
    ext: { policyDimensions: ["notional"] },
    ...facts,
  });

const NOTION_FACTS = { layer: "connector", connector: "notion", exposure: "deferred" } as const;
const service = (
  tools: ToolContract[],
  manifest: Partial<Omit<ConnectorManifest, "tools">> = {},
): ConnectorManifest => ({
  id: "notion",
  title: "Notion",
  kind: "service",
  source: "catalog",
  implementation: "native",
  auth: "oauth2",
  oauth: {
    provider: "google",
    readScopes: ["https://example.com/notion.read"],
    writeScopes: ["https://example.com/notion.write"],
  },
  egress: ["api.notion.com"],
  dataUse: "standard",
  cardKinds: [],
  tools,
  ...manifest,
});
describe("资金写（ADR-0218 / ADR-0288 §3）", () => {
  it("只能在 kind: venue 的清单里", () => {
    expect(() => registry(hl(venueWrite("hl__place_order")))).not.toThrow();
    expect(() =>
      registry(service([venueWrite("notion__place_order", { connector: "notion", ext: {} })])),
    ).toThrow(/"notion__place_order" is venue_write but connector "notion" is service/);
  });

  it("mcp 实现与 source: owner 的清单不得含资金写（即便 kind: venue）", () => {
    expect(() =>
      registry({
        ...hl(venueWrite("hl__place_order")),
        implementation: "mcp",
        mcp: {
          serverUrl: "https://mcp.example/mcp",
          tools: { hl__place_order: { remote: "place", schemaHash: `sha256:${"a".repeat(64)}` } },
        },
      }),
    ).toThrow(/"hl__place_order" is venue_write but connector "hl" is catalog\/mcp/);
    expect(() => registry({ ...hl(venueWrite("hl__place_order")), source: "owner" })).toThrow(
      /"hl__place_order" is venue_write but connector "hl" is owner\/native/,
    );
  });

  it("闸维度只给资金写，且须在清单里", () => {
    expect(() =>
      registry(hl(venueWrite("hl__place_order", { ext: { policyDimensions: ["leverage"] } }))),
    ).toThrow(/"hl__place_order" uses policy dimension "leverage" not declared by connector "hl"/);
    expect(() =>
      registry(hl(tool("hl__get_account", { ...HL_FACTS, ext: { policyDimensions: [] } }))),
    ).toThrow(/"hl__get_account" declares policyDimensions but is not a venue_write/);
    expect(policyDimensionsOf(venueWrite("hl__place_order").facts)).toEqual(["notional"]);
  });
});

describe("执行端（ADR-0300 §4 / ADR-0292 §1）", () => {
  it("调用即污染只给执行端，种类须在污染来源词表里；访问器按 tool 名记来源", () => {
    expect(() =>
      registry(fakeCorePack(tool("lookup", { taintSource: { kind: "computer" } }))),
    ).toThrow(/"lookup" taints on call but is core-layer/);
    const exec = tool("computer__exec", {
      layer: "execution",
      effect: "unattended",
      taintSource: { kind: "computer" },
      ext: { writesIntoComputer: true },
    });
    expect(callTaintSource(exec)).toEqual({ kind: "computer", ref: "computer__exec" });
    expect(callTaintSource(tool("lookup", {}))).toBeNull();
    expect(writesIntoComputer(exec.facts)).toBe(true);
    expect(writesIntoComputer(tool("lookup", {}).facts)).toBe(false);
  });
});
