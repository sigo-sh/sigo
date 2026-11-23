import { describe, expect, it } from "vitest";

import { mcpOverlayDrift, mcpResultJson, mcpResultText, mcpToolSchemaHash } from "./mcpTools";

const TOOL = {
  name: "notion-search",
  description: "Search.",
  inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
};

describe("mcpToolSchemaHash（ADR-0291 §3.4 冻结）", () => {
  it("与键序无关；改描述或入参即变", async () => {
    const hash = await mcpToolSchemaHash(TOOL);
    expect(hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(
      await mcpToolSchemaHash({
        inputSchema: {
          required: ["query"],
          properties: { query: { type: "string" } },
          type: "object",
        },
        description: "Search.",
        name: "notion-search",
      }),
    ).toBe(hash);
    expect(await mcpToolSchemaHash({ ...TOOL, description: "Search!" })).not.toBe(hash);
    expect(
      await mcpToolSchemaHash({ ...TOOL, inputSchema: { ...TOOL.inputSchema, required: [] } }),
    ).not.toBe(hash);
  });
});

describe("mcpOverlayDrift", () => {
  it("哈希对不上 / 远端不见了的白名单 tool 才算漂移；白名单外的不管", async () => {
    const frozen = await mcpToolSchemaHash(TOOL);
    const overlay = {
      notion__search_pages: { remote: "notion-search", schemaHash: frozen },
      notion__fetch_page: { remote: "notion-fetch", schemaHash: frozen },
    };
    expect(await mcpOverlayDrift(overlay, [TOOL, { name: "notion-extra" }])).toEqual([
      { tool: "notion__fetch_page", remote: "notion-fetch", expected: frozen, observed: null },
    ]);
    const changed = { ...TOOL, description: "changed" };
    const drift = await mcpOverlayDrift(overlay, [changed]);
    expect(drift.map((entry) => entry.tool).sort()).toEqual([
      "notion__fetch_page",
      "notion__search_pages",
    ]);
    expect(drift.find((entry) => entry.tool === "notion__search_pages")?.observed).toBe(
      await mcpToolSchemaHash(changed),
    );
  });
});

describe("mcpResultText（ADR-0288 §9）", () => {
  it.each<[string, unknown, ReturnType<typeof mcpResultText>]>([
    [
      "text 块按序拼接",
      {
        content: [
          { type: "text", text: "a" },
          { type: "text", text: "b" },
        ],
      },
      { text: "a\n\nb", omitted: [], isError: false },
    ],
    [
      "structuredContent 优先",
      { content: [{ type: "text", text: "ignored" }], structuredContent: { id: "p1" } },
      { text: '{"id":"p1"}', omitted: [], isError: false },
    ],
    [
      "image / audio / resource / resource_link 丢弃并注明（去重）",
      {
        content: [
          { type: "image", data: "x", mimeType: "image/png" },
          { type: "image", data: "y", mimeType: "image/png" },
          { type: "audio", data: "z", mimeType: "audio/wav" },
          { type: "resource", resource: { uri: "file:///a" } },
          { type: "resource_link", uri: "file:///b" },
        ],
      },
      { text: "", omitted: ["image", "audio", "resource"], isError: false },
    ],
    [
      "isError",
      { content: [{ type: "text", text: "nope" }], isError: true },
      { text: "nope", omitted: [], isError: true },
    ],
    ["坏形状按错误", "oops", { text: "", omitted: [], isError: true }],
  ])("%s", (_name, result, expected) => {
    expect(mcpResultText(result)).toEqual(expected);
  });

  it("mcpResultJson：结构化或 JSON 文本里的对象", () => {
    expect(mcpResultJson({ structuredContent: { page_id: "p" } })).toEqual({ page_id: "p" });
    expect(mcpResultJson({ content: [{ type: "text", text: '{"pages":[]}' }] })).toEqual({
      pages: [],
    });
    expect(mcpResultJson({ content: [{ type: "text", text: "not json" }] })).toBeNull();
  });
});
