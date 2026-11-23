import { z } from "zod";

import type { ConnectorManifest } from "./connectorManifest";
import type { BuiltinToolPack, ToolContract, ToolFacts } from "./toolFacts";

// 测试摆设（`/testing` 门）：造 tool / 内置包 / Connector 清单的最小合法形状，断言单测与能力包的装配测共用。

/** 只读、直出、两个来源都可见、不产卡的核心层事实。 */
export const READ_FACTS: ToolFacts = {
  layer: "core",
  effect: "read",
  concurrency: "parallel",
  networks: ["mainnet", "testnet"],
  exposure: "direct",
  sources: ["user", "routine"],
  taintSource: false,
  cardKinds: [],
};

/** 一个 tool：入参空对象，事实在 {@link READ_FACTS} 上覆盖。 */
export function fakeTool(name: string, facts: Partial<ToolFacts> = {}): ToolContract {
  return { name, description: name, input: z.strictObject({}), facts: { ...READ_FACTS, ...facts } };
}

/** 核心层内置包。 */
export function fakeCorePack(...tools: ToolContract[]): BuiltinToolPack {
  return { id: "core", layer: "core", tools };
}

/** 官方目录、原生实现、无鉴权的外部服务清单（字段可覆盖）。 */
export function fakeManifest(
  id: string,
  tools: readonly ToolContract[],
  overrides: Partial<Omit<ConnectorManifest, "id" | "tools">> = {},
): ConnectorManifest {
  return {
    id,
    title: id,
    kind: "service",
    source: "catalog",
    implementation: "native",
    auth: "none",
    egress: [`${id}.example.com`],
    dataUse: "standard",
    cardKinds: [],
    tools,
    ...overrides,
  };
}
