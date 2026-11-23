import type { McpCatalogOverlay } from "@sigla/agent-tooling";

import { NOTION_TOOL_NAMES, type NotionToolName } from "./notionTools";

// `notion` 的 MCP 叠加层（SIGLA-2399，ADR-0288 §1 §9，ADR-0291 §3.4）：Sigla tool → 远端 tool 名 + 冻结的 schema 哈希，以及入参映射（纯函数）。
// 远端 tool 面以冻结时的 `tools/list` 为准；Run 内首次连接比对哈希，不一致的 tool 下线并告警运维（告警里带实测哈希前缀），由 Sigla 审过后
// 改这里发版——不让所有者重批。Notion 改坏了 tool 面，退路是改成 native（ADR-0291 §3.4）。
//
// 冻结哈希 = 2026-11-18 真连 `mcp.notion.com` 的 `tools/list` 实测（快照在 `@sigla/bot/testing` 的 `notionRemoteTools.json`，与 testnet
// 漂移告警的实测哈希一致）；下面的入参映射已按真实 inputSchema 核对（search `query`、fetch `id`、create `pages[].properties.title` +
// `content` + `parent.page_id`、update `page_id` + `replace_content` + `new_str`）。

/** 生产 MCP endpoint（Streamable HTTP）。 */
export const NOTION_MCP_SERVER_URL = "https://mcp.notion.com/mcp";
/** Notion MCP 授权服务器的 issuer（RFC 8414 元数据里的 `issuer` 须与它全等）。 */
export const NOTION_MCP_ISSUER = "https://mcp.notion.com";

export const NOTION_REMOTE_TOOLS = {
  search: "notion-search",
  fetch: "notion-fetch",
  createPages: "notion-create-pages",
  updatePage: "notion-update-page",
} as const;

export const NOTION_MCP_OVERLAY: McpCatalogOverlay = {
  serverUrl: NOTION_MCP_SERVER_URL,
  tools: {
    [NOTION_TOOL_NAMES.searchPages]: {
      remote: NOTION_REMOTE_TOOLS.search,
      schemaHash: "sha256:80ed862cbab9b7cc87de48611971f697b5852fb6bc85805081fecb12d90ca63f",
    },
    [NOTION_TOOL_NAMES.fetchPage]: {
      remote: NOTION_REMOTE_TOOLS.fetch,
      schemaHash: "sha256:03dbea41311d17025864b454891a071748660c2e352c5a991e4262721455918f",
    },
    [NOTION_TOOL_NAMES.createPage]: {
      remote: NOTION_REMOTE_TOOLS.createPages,
      schemaHash: "sha256:02f6e9cdb9d42f24dc5771dbea417820d58267288a4583943de98a5fc95a0af4",
    },
    [NOTION_TOOL_NAMES.updatePage]: {
      remote: NOTION_REMOTE_TOOLS.updatePage,
      schemaHash: "sha256:8b107b6b3b12b9e7d0eef03b6d144988671ef1e2efb3711ee04dc6ef7b81a254",
    },
  },
};

/** Sigla 入参（已过 Sigla schema）→ 远端 `tools/call` 的 arguments。 */
export function notionRemoteArgs(
  name: NotionToolName,
  args: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  switch (name) {
    case NOTION_TOOL_NAMES.searchPages:
      return { query: args["query"] };
    case NOTION_TOOL_NAMES.fetchPage:
      return { id: args["id"] };
    case NOTION_TOOL_NAMES.createPage:
      return {
        pages: [
          {
            properties: { title: args["title"] },
            ...(typeof args["content"] === "string" ? { content: args["content"] } : {}),
          },
        ],
        ...(typeof args["parentPageId"] === "string"
          ? { parent: { page_id: args["parentPageId"] } }
          : {}),
      };
    case NOTION_TOOL_NAMES.updatePage:
      return { page_id: args["pageId"], command: "replace_content", new_str: args["content"] };
  }
}
