import { describe, expect, it } from "vitest";

import { skillConnectorOptions } from "./skillRequirements";

describe("skillConnectorOptions（「需要的连接」可选项，两壳同一份）", () => {
  it("已有连接 ∪ 目录项，按 connector 去重（先到的标题为准），自加 MCP 形状筛掉", () => {
    expect(
      skillConnectorOptions([
        { connectorId: "hl", title: "Hyperliquid" },
        { connectorId: "gmail", title: "Gmail (work)" },
        { connectorId: "mcp_notes", title: "Notes" },
        { connectorId: "gmail", title: "Gmail" },
        { connectorId: "google-calendar", title: "Google Calendar" },
      ]),
    ).toEqual([
      { connectorId: "hl", title: "Hyperliquid" },
      { connectorId: "gmail", title: "Gmail (work)" },
      { connectorId: "google-calendar", title: "Google Calendar" },
    ]);
  });
});
