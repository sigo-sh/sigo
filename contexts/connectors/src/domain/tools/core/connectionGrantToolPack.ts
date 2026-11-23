import {
  insertToolsAfter,
  type BuiltinToolPack,
  type ToolContract,
  type ToolFacts,
} from "@sigla/agent-tooling";

import { PROPOSE_CONNECTION_GRANT_TOOL } from "../../connections/connectionGrantProtocol";
import {
  PROPOSE_CONNECTION_GRANT_DESCRIPTION,
  ProposeConnectionGrantInputSchema,
} from "./connectionGrantTool";

// `propose_connection_grant` 的 tool 契约（SIG-234 从核心 `CORE_TOOL_PACK` 退出，ADR-0327 规则二：核心不含其他能力的 tool 定义）。并回核心那一组
// 原位（画像退役之后）：`tool_search` 的分组名单按注册单位分组，给模型的定义序与分组名逐字不变（`toolDefinitions.snapshot.test.ts` 钉住）。

/**
 * 持久变更、恒进确认卡；无人值守的 routine 来源 Run 不挂。生来延迟（SIGLA-2396）：常驻集只剩 ≈ 250 token 余量，系统提示的连接名单在只读的
 * 可写连接上点名它，模型按名加载。
 */
const CONNECTION_GRANT_FACTS: ToolFacts = {
  layer: "core",
  networks: ["mainnet", "testnet"],
  exposure: "deferred",
  cardKinds: [],
  effect: { approval: "persistent_change" },
  concurrency: "serial",
  sources: ["user"],
  taintSource: false,
};

export const CONNECTION_GRANT_TOOL: ToolContract = {
  name: PROPOSE_CONNECTION_GRANT_TOOL,
  description: PROPOSE_CONNECTION_GRANT_DESCRIPTION,
  input: ProposeConnectionGrantInputSchema,
  facts: CONNECTION_GRANT_FACTS,
};

/** 把 `propose_connection_grant` 并回核心包：紧跟画像退役。 */
export function insertConnectionGrantTool(core: BuiltinToolPack): BuiltinToolPack {
  return insertToolsAfter(core, "retire_profile_entry", [CONNECTION_GRANT_TOOL]);
}
