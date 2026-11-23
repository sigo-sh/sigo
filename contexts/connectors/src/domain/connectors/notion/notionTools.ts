import { z } from "zod";

import { serviceEnvelopeShape, untrustedText } from "@sigla/agent-tooling";

import { MCP_OMITTED_CONTENT } from "../mcp/mcpTools";

// `notion` 的 Sigla 侧 tool 契约（SIGLA-2399，ADR-0291 §3.4）：经 Notion 官方远端 MCP 实现，模型看到的名字、description、入参由 Sigla
// 定（叠加层把它们映射到远端 tool，见 `notionOverlay.ts`）。白名单只放搜索 / 读页与库（读）和建页 / 改页（自有写）；评论、移动、复制、
// 建库等 v1 不放。读结果是 Notion 返回的 markdown / JSON，整段按 (c) 包裹并污染 Run（ADR-0288 §9）。
// 判官：https://developers.notion.com/guides/mcp/build-mcp-client ·
// https://developers.notion.com/guides/mcp/tools-search-reference.md · https://developers.notion.com/guides/mcp/tools-pages-reference.md

export const NOTION_CONNECTOR_ID = "notion";

export const NOTION_TOOL_NAMES = {
  searchPages: "notion__search_pages",
  fetchPage: "notion__fetch_page",
  createPage: "notion__create_page",
  updatePage: "notion__update_page",
} as const;
export type NotionToolName = (typeof NOTION_TOOL_NAMES)[keyof typeof NOTION_TOOL_NAMES];

export const NOTION_WRITE_TOOL_NAMES = [
  NOTION_TOOL_NAMES.createPage,
  NOTION_TOOL_NAMES.updatePage,
] as const;
export type NotionWriteToolName = (typeof NOTION_WRITE_TOOL_NAMES)[number];
export type NotionReadToolName = Exclude<NotionToolName, NotionWriteToolName>;

export function isNotionTool(name: string): name is NotionToolName {
  return (Object.values(NOTION_TOOL_NAMES) as string[]).includes(name);
}

export function isNotionWriteTool(name: string): name is NotionWriteToolName {
  return (NOTION_WRITE_TOOL_NAMES as readonly string[]).includes(name);
}

/** Notion 页 / 库 id（32 位 hex，可带连字符）或 notion.so 链接：只放标识字符。 */
export const NOTION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9:/._?=&#%-]{0,299}$/;
/** 写入的 markdown 上限：一次写一页的量，卡上能看完。 */
export const NOTION_CONTENT_MAX = 20_000;
export const NOTION_TITLE_MAX = 200;
/** 读结果上限（进模型前再按单 tool 8K 截断）。 */
export const NOTION_RESULT_MAX_CHARS = 20_000;

const NotionIdInput = z
  .string()
  .regex(NOTION_ID_PATTERN, "must be a Notion page / database id or URL")
  .describe("A Notion page or database id, or its notion.so URL (from notion__search_pages).");

// ── 读 ───────────────────────────────────────────────────────────────────────

export const SearchPagesInputSchema = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .describe("Short keywords or a page title to search for in the owner's Notion workspace."),
});
export type SearchPagesInput = z.output<typeof SearchPagesInputSchema>;

export const FetchPageInputSchema = z.strictObject({ id: NotionIdInput });
export type FetchPageInput = z.output<typeof FetchPageInputSchema>;

/** 读结果：Notion 返回的内容整段是 (c)；丢掉的图片 / 音频 / 资源在 `omitted` 里注明。 */
export const NotionReadOutputSchema = z.strictObject({
  ...serviceEnvelopeShape(NOTION_CONNECTOR_ID),
  result: untrustedText({ maxChars: NOTION_RESULT_MAX_CHARS }),
  omitted: z.array(z.enum(MCP_OMITTED_CONTENT)),
});
export type NotionReadOutput = z.output<typeof NotionReadOutputSchema>;

// ── 自有写 ────────────────────────────────────────────────────────────────────

export const CreatePageInputSchema = z.strictObject({
  title: z.string().trim().min(1).max(NOTION_TITLE_MAX).describe("Page title."),
  content: z
    .string()
    .max(NOTION_CONTENT_MAX)
    .optional()
    .describe("Page body in Notion-flavored Markdown."),
  parentPageId: NotionIdInput.optional().describe(
    "Create it under this page (from notion__search_pages). Omit to create a private page.",
  ),
});
export type CreatePageInput = z.output<typeof CreatePageInputSchema>;

export const UpdatePageInputSchema = z.strictObject({
  pageId: NotionIdInput,
  content: z
    .string()
    .min(1)
    .max(NOTION_CONTENT_MAX)
    .describe(
      "The page's new full body in Notion-flavored Markdown. It replaces the current body, so fetch the page first and keep what should stay.",
    ),
});
export type UpdatePageInput = z.output<typeof UpdatePageInputSchema>;
