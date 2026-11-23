import { describe, expect, it } from "vitest";

import { TOOL_SEARCH_NAME } from "@sigla/agent-tooling";
import { COMPUTER_GATE, DESKTOP_GATE } from "@sigla/execution-target/server";

import { botToolRegistry } from "../owner/toolPacks";
import { V1_CATALOG_CONNECTORS, v1CatalogRegistry } from "./syntheticCatalog";

// 合成清单（SIGLA-2388）：走生产同一个注册表断言，常驻集与生产逐个相同（connector tool 全部 deferred），名单按组列出。
const HL = { hl: { level: "write", aliases: ["hl"], writeAliases: ["hl"] } } as const;

describe("v1CatalogRegistry()", () => {
  const gates = {
    connectorGrants: Object.fromEntries(
      ["hl", ...V1_CATALOG_CONNECTORS].map(
        (id) => [id, { level: "write", aliases: [id], writeAliases: [id] }] as const,
      ),
    ),
    enabledGates: new Set([COMPUTER_GATE, DESKTOP_GATE]),
  } as const;

  it("加全部 v1 connector + 2 个自加 MCP 不改常驻集", () => {
    const resident = (registry: ReturnType<typeof botToolRegistry>) =>
      registry.names.filter((name) => registry.mustContract(name).facts.exposure === "direct");
    expect(resident(v1CatalogRegistry())).toEqual(resident(botToolRegistry()));
  });

  it("tool_search 名单按 connector 分组；自加 MCP 组头只用所有者备注，不带 server description", () => {
    const description = v1CatalogRegistry().description(TOOL_SEARCH_NAME, gates);
    expect(description).toContain(
      "google_calendar (Google Calendar): google_calendar__list_calendars",
    );
    expect(description).toContain('mcp_research (owner note: "my research notes server"): ');
    expect(description).not.toContain("Calendar events meetings email inbox");
  });

  it("不授予就不可加载；read 只放只读 tool", () => {
    const scope = {
      source: "user",
      searchAllowed: true,
      connectorGrants: HL,
      enabledGates: new Set<never>(),
    } as const;
    expect(
      v1CatalogRegistry()
        .loadableToolNames(scope)
        .filter((name) => name.startsWith("gmail__")),
    ).toEqual([]);
    const gmail = (level: "read" | "write") =>
      v1CatalogRegistry()
        .loadableToolNames({
          ...scope,
          connectorGrants: {
            ...HL,
            gmail: { level, aliases: ["work"], writeAliases: level === "write" ? ["work"] : [] },
          },
        })
        .filter((name) => name.startsWith("gmail__"));
    expect(gmail("write")).toHaveLength(4);
    expect(gmail("read")).toHaveLength(2);
    expect(
      gmail("read").every((name) => v1CatalogRegistry().mustContract(name).facts.effect === "read"),
    ).toBe(true);
  });
});
