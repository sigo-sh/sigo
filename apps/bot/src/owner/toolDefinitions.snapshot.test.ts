import { describe, expect, it } from "vitest";

import {
  createToolRegistry,
  toolInputJsonSchema,
  type ConnectorGrants,
} from "@sigla/agent-tooling";
import {
  COMPUTER_GATE,
  COMPUTER_TOOL_PACK,
  DESKTOP_GATE,
  DESKTOP_TOOL_PACK,
} from "@sigla/execution-target/server";
import { HL_CONNECTOR } from "@sigla/trade-execution/server";

import { BOT_CORE_TOOL_PACK, BOT_REGISTRY_OPTIONS } from "./toolPacks";

// 给模型的 tool 定义快照（SIGLA-2386）：名字、顺序、description、入参 JSON Schema 逐字钉住——它们是 prompt 缓存前缀，
// 注册单位 / 层改名这类重构不得改动它们。`tool_search` 的分组名单在同一授予下逐字不变（SIGLA-2388），也由这里钉住。装配序同 `apps/bot/src/owner/toolPacks.ts`。
// skills 发布的 tool 并进核心那一组（`tool_search` 分组名单按注册单位分组，定义序与分组名逐字不变）；同 `apps/bot` 的装配。
const REGISTRY = createToolRegistry(
  [HL_CONNECTOR, BOT_CORE_TOOL_PACK, COMPUTER_TOOL_PACK, DESKTOP_TOOL_PACK],
  BOT_REGISTRY_OPTIONS,
);

const HL_WRITE: ConnectorGrants = { hl: { level: "write", aliases: ["hl"], writeAliases: ["hl"] } };

function definitions(connectorGrants: ConnectorGrants, executionAllowed = false) {
  const gates = {
    connectorGrants,
    enabledGates: new Set(executionAllowed ? [COMPUTER_GATE, DESKTOP_GATE] : []),
  };
  return REGISTRY.names.map((name) => ({
    name,
    description: REGISTRY.description(name, gates),
    parameters: toolInputJsonSchema(REGISTRY.mustContract(name)),
  }));
}

describe("tool 定义快照（缓存前缀不变）", () => {
  it("HL 授予 write、两个执行端都开（tool_search 名单逐字钉住，ADR-0294 §4）", async () => {
    await expect(JSON.stringify(definitions(HL_WRITE, true), null, 2)).toMatchFileSnapshot(
      "./__snapshots__/toolDefinitions.all-venues.snap",
    );
  });

  it("HL 授予 off（tool_search 只内联非 connector 的 deferred 名）", async () => {
    await expect(JSON.stringify(definitions({}), null, 2)).toMatchFileSnapshot(
      "./__snapshots__/toolDefinitions.no-venues.snap",
    );
  });
});
