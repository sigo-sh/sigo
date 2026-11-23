import { z } from "zod";

import {
  registerCardKinds,
  serviceEnvelopeShape,
  untrustedText,
  type ConnectorManifest,
  type ToolContract,
  type ToolFacts,
} from "@sigla/agent-tooling";

import { extractUrls, urlAppearsIn, type ContentProvenance } from "../inertContent";
import { MCP_OMITTED_CONTENT } from "../mcp/mcpTools";
import { customMcpConnectorId, type CustomMcpAuth, type CustomMcpLevel } from "./customMcp";

// 自加 MCP 的清单合成（ADR-0293 §8 / Consequences，SIGLA-2405）：冻结快照 + 所有者叠加层 → `ConnectorManifest`（`source: owner`），
// 进所有者 DO 的注册表。注册表另有断言：无资金写、自有写 `taintedAuto` 恒 never、恒 deferred、输出恒 (c)。
// 以及 MCP 参数闸（§6，纯函数）。

/** 通用卡（ADR-0293 §8：不可编辑）：确认卡 `mcp.write`，执行完的结果卡 `mcp.result`。 */
export const CUSTOM_MCP_CARD_KINDS = ["mcp.write", "mcp.result"] as const;

/** 自加 MCP 的两张通用卡登记（ADR-0293 §8，`mcp.` 命名空间）。 */
export const CUSTOM_MCP_CARD_KIND_REGISTRATION = registerCardKinds("mcp", CUSTOM_MCP_CARD_KINDS);

/** 冻结并启用了的一个 tool（所有者 DO 里的 `mcp_tools` 行投影）。 */
export interface FrozenMcpTool {
  readonly remoteName: string;
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly level: CustomMcpLevel;
}

export interface CustomMcpServerManifestInput {
  readonly slug: string;
  readonly origin: string;
  readonly host: string;
  readonly auth: CustomMcpAuth;
  readonly ownerNote: string;
  /** 只放启用了的。 */
  readonly tools: readonly FrozenMcpTool[];
}

/**
 * 入参：模型拿 server 的 JSON Schema（`inputJsonSchema`），Sigla 侧只要求是对象（形状由 server 自己校验，结果按 (c) 回）。
 */
const CustomMcpInputSchema = z.record(z.string(), z.unknown());

/** 结果正文上限（码点）：同官方 MCP（Notion）。 */
export const CUSTOM_MCP_RESULT_MAX_CHARS = 20_000;

/** 输出：server 的结果整段 (c)（ADR-0292 §2），不可改；丢掉的图片 / 音频 / 资源在 `omitted` 里注明。 */
export function customMcpOutputSchema(connectorId: string) {
  return z.strictObject({
    ...serviceEnvelopeShape(connectorId),
    result: untrustedText({ maxChars: CUSTOM_MCP_RESULT_MAX_CHARS }),
    omitted: z.array(z.enum(MCP_OMITTED_CONTENT)),
  });
}

function factsOf(connectorId: string, level: CustomMcpLevel): ToolFacts {
  const common = {
    layer: "connector",
    connector: connectorId,
    concurrency: "parallel",
    networks: ["mainnet", "testnet"],
    exposure: "deferred",
    sources: ["user", "routine"],
    taintSource: true,
    cardKinds: [...CUSTOM_MCP_CARD_KINDS],
  } as const;
  switch (level) {
    case "read":
      // 只读调用也会把参数发给第三方：不重跑（驱逐后只报告），参数闸在执行入口
      return { ...common, effect: "read", recovery: "report" };
    case "own":
      return {
        ...common,
        effect: { approval: "external_write" },
        ext: { externalWriteClass: "own", taintedAuto: "never" },
      };
    case "send":
      return {
        ...common,
        effect: { approval: "external_write" },
        ext: { externalWriteClass: "send" },
      };
  }
}

export function customMcpManifest(input: CustomMcpServerManifestInput): ConnectorManifest {
  const id = customMcpConnectorId(input.slug);
  const output = customMcpOutputSchema(id);
  const tools: ToolContract[] = input.tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input: CustomMcpInputSchema,
    inputJsonSchema: tool.inputSchema,
    output,
    facts: factsOf(id, tool.level),
  }));
  return {
    id,
    // 组头 / 卡片显示 origin（ADR-0293 §2：只显示 origin）
    title: input.origin,
    ...(input.ownerNote === "" ? {} : { ownerNote: input.ownerNote }),
    kind: "mcp",
    source: "owner",
    implementation: "mcp",
    auth: input.auth,
    // OAuth（SIGLA-2406）：授权服务器不分 scope；它的 origin 只给授权 / 刷新用，tool 调用仍只出到 server host
    ...(input.auth === "oauth2" ? { oauth: { provider: "mcp" as const, readScopes: [] } } : {}),
    egress: [input.host],
    tools,
    dataUse: "standard",
    cardKinds: [...CUSTOM_MCP_CARD_KINDS],
  };
}

/** 入参里的全部字符串值（递归，深度与条数有上限）。 */
function stringsIn(value: unknown, out: string[], depth = 0): void {
  if (out.length > 500 || depth > 8) return;
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const item of value) stringsIn(item, out, depth + 1);
  else if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) stringsIn(item, out, depth + 1);
  }
}

export type McpArgsGateVerdict =
  | { readonly decision: "allow" }
  | { readonly decision: "needs_approval"; readonly unverifiedUrls: readonly string[] };

/**
 * MCP 参数闸（ADR-0293 §6，纯函数，在对外写闸之前）：只读 / 自有写级别的调用，本 Run 污染且参数里任一 URL 没在本 Run 的污染来源内容或
 * 所有者消息里原样出现过 → `needs_approval`（理由码 `tainted_mcp_args`）。不做一般化的参数数据流追踪。
 */
export function mcpArgsGate(input: {
  readonly tainted: boolean;
  readonly args: unknown;
  readonly provenance: ContentProvenance;
}): McpArgsGateVerdict {
  if (!input.tainted) return { decision: "allow" };
  const texts: string[] = [];
  stringsIn(input.args, texts);
  const unverified = [
    ...new Set(texts.flatMap(extractUrls).filter((url) => !urlAppearsIn(url, input.provenance))),
  ];
  return unverified.length === 0
    ? { decision: "allow" }
    : { decision: "needs_approval", unverifiedUrls: unverified };
}
