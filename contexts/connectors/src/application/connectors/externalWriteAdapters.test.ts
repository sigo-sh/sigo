import { describe, expect, it } from "vitest";

import type { Connection } from "../../domain/connections/connection";
import { NOTION_TOOL_NAMES } from "../../domain/connectors/notion/notionTools";
import { notionWriteAdapter } from "./externalWriteAdapters";
import type { McpSessionPool } from "./mcp/mcpSessions";

// Notion 写的「所有者独占空间」判据（SIGLA-2399 security-review）：只有不挂父页的建页算独占；挂父页 / 改页按共享目标走人审。
describe("notionWriteAdapter.ownSpace", () => {
  const adapter = notionWriteAdapter({} as McpSessionPool);
  const connection = {} as Connection;

  it("不挂父页的建页 = 所有者独占（可走 auto_own）", () => {
    expect(adapter.ownSpace(NOTION_TOOL_NAMES.createPage, { title: "Note" }, connection)).toBe(
      true,
    );
  });

  it("挂在父页下的建页、改已有页 = 可能共享，不算独占", () => {
    expect(
      adapter.ownSpace(
        NOTION_TOOL_NAMES.createPage,
        { title: "Note", parentPageId: "1f2e3d4c5b6a79881f2e3d4c5b6a7988" },
        connection,
      ),
    ).toBe(false);
    expect(
      adapter.ownSpace(
        NOTION_TOOL_NAMES.updatePage,
        { pageId: "1f2e3d4c5b6a79881f2e3d4c5b6a7988", content: "x" },
        connection,
      ),
    ).toBe(false);
  });
});
