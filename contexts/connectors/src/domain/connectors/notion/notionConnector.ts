import {
  registerCardKinds,
  type ConnectorManifest,
  type ToolContract,
  type ToolFacts,
} from "@sigla/agent-tooling";

import { NOTION_MCP_OVERLAY } from "./notionOverlay";
import {
  CreatePageInputSchema,
  FetchPageInputSchema,
  NOTION_CONNECTOR_ID,
  NOTION_TOOL_NAMES,
  NotionReadOutputSchema,
  SearchPagesInputSchema,
  UpdatePageInputSchema,
} from "./notionTools";

// `notion` 清单（SIGLA-2399，ADR-0291 §3.4）：service · mcp · oauth2，经 Notion 官方远端 MCP（v1 唯一走 MCP 的目录项）。两个读 + 两个
// 自有写；非 venue connector 恒 deferred，经 `tool_search` 加载。授权一次即覆盖读写（Notion MCP 不分 scope），开写不用增量授权。
// 内容使用不设限（`standard`：ADR-0299 §5 的不可训练只覆盖 Google Workspace）。出网只到 `mcp.notion.com`：MCP endpoint 与 OAuth
// 授权服务器同主机（https://developers.notion.com/guides/mcp/build-mcp-client）。

const READ_FACTS = {
  layer: "connector",
  connector: NOTION_CONNECTOR_ID,
  effect: "read",
  concurrency: "parallel",
  networks: ["mainnet", "testnet"],
  exposure: "deferred",
  sources: ["user", "routine"],
  // MCP 结果一律按 (c) 包裹并污染 Run（ADR-0288 §9）
  taintSource: true,
  cardKinds: [],
} as const satisfies Partial<ToolFacts>;

const WRITE_FACTS = {
  layer: "connector",
  connector: NOTION_CONNECTOR_ID,
  effect: { approval: "external_write" },
  concurrency: "parallel",
  networks: ["mainnet", "testnet"],
  exposure: "deferred",
  sources: ["user", "routine"],
  taintSource: false,
  cardKinds: ["notion.page"],
} as const satisfies Partial<ToolFacts>;

const TOOLS: readonly ToolContract[] = [
  {
    name: NOTION_TOOL_NAMES.searchPages,
    description:
      "Search the owner's Notion workspace for pages and databases by keywords or title. Returns matching items with their ids and URLs.",
    input: SearchPagesInputSchema,
    output: NotionReadOutputSchema,
    facts: READ_FACTS,
  },
  {
    name: NOTION_TOOL_NAMES.fetchPage,
    description:
      "Read one Notion page or database in full (as Markdown) by its id or URL from notion__search_pages.",
    input: FetchPageInputSchema,
    output: NotionReadOutputSchema,
    facts: READ_FACTS,
  },
  {
    name: NOTION_TOOL_NAMES.createPage,
    description:
      "Create a new page in the owner's Notion workspace, optionally under a parent page. The owner confirms it on a card before it is created.",
    input: CreatePageInputSchema,
    facts: {
      ...WRITE_FACTS,
      ext: {
        externalWriteClass: "own",
        taintedAuto: "additive",
        editableFields: ["title", "content"],
      },
    },
  },
  {
    name: NOTION_TOOL_NAMES.updatePage,
    description:
      "Replace the body of an existing Notion page. Fetch the page first and keep what should stay. The owner confirms it on a card first.",
    input: UpdatePageInputSchema,
    facts: {
      ...WRITE_FACTS,
      ext: { externalWriteClass: "own", taintedAuto: "never", editableFields: ["content"] },
    },
  },
];

/** 本 connector 产的卡（ADR-0221 §6，`<id>.` 命名空间）。 */
export const NOTION_CARD_KINDS = registerCardKinds(NOTION_CONNECTOR_ID, ["notion.page"]);

export const NOTION_CONNECTOR: ConnectorManifest = {
  id: NOTION_CONNECTOR_ID,
  title: "Notion",
  kind: "service",
  source: "catalog",
  implementation: "mcp",
  auth: "oauth2",
  oauth: { provider: "mcp", readScopes: [] },
  mcp: NOTION_MCP_OVERLAY,
  egress: ["mcp.notion.com"],
  dataUse: "standard",
  tools: TOOLS,
  cardKinds: NOTION_CARD_KINDS.kinds,
};
