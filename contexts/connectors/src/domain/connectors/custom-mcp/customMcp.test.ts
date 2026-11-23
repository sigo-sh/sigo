import { describe, expect, it } from "vitest";

import { EMPTY_PROVENANCE } from "../inertContent";
import {
  customMcpServerLimit,
  customMcpToolNameFor,
  isCustomMcpToolName,
  parseCustomMcpUrl,
  planLimitedServers,
  suggestCustomMcpSlug,
} from "./customMcp";
import { mcpArgsGate } from "./customMcpManifest";
import {
  customMcpToolNames,
  DEFAULT_MONEY_LOCK_RULES,
  mentionsMoney,
  normalizeMcpDescription,
  resolveToolSettings,
  reviewMcpTools,
} from "./customMcpReview";

describe("parseCustomMcpUrl（ADR-0293 §2）", () => {
  it("https 域名、443 省略：放行，明文只给 origin", () => {
    const verdict = parseCustomMcpUrl("https://mcp.example.com/u/secret-key/mcp");
    expect(verdict).toEqual({
      ok: true,
      url: "https://mcp.example.com/u/secret-key/mcp",
      origin: "https://mcp.example.com",
      host: "mcp.example.com",
    });
    expect(parseCustomMcpUrl("https://mcp.example.com:443/mcp").ok).toBe(true);
  });

  it.each([
    ["http://mcp.example.com/mcp", "not_https"],
    ["https://mcp.example.com:8443/mcp", "port_not_allowed"],
    ["https://user:pw@mcp.example.com/mcp", "credentials_in_url"],
    ["https://mcp.example.com/mcp#frag", "fragment_not_allowed"],
    ["https://127.0.0.1/mcp", "host_not_allowed"],
    ["https://[::1]/mcp", "host_not_allowed"],
    ["https://localhost/mcp", "host_not_allowed"],
    ["https://box.internal/mcp", "host_not_allowed"],
    ["https://metadata.google.internal/x", "host_not_allowed"],
    ["https://api.sigla.pro/mcp", "host_not_allowed"],
    ["https://api.hyperliquid.xyz/mcp", "host_not_allowed"],
    ["not a url", "invalid_url"],
  ])("%s → %s", (url, error) => {
    expect(parseCustomMcpUrl(url)).toEqual({ ok: false, error });
  });

  it("本地替身 origin 只在显式给出时放行（部署环境不给）", () => {
    expect(parseCustomMcpUrl("http://127.0.0.1:8797/mcp").ok).toBe(false);
    expect(
      parseCustomMcpUrl("http://127.0.0.1:8797/mcp", { devLoopbackOrigin: "http://127.0.0.1:8797" })
        .ok,
    ).toBe(true);
  });
});

describe("命名", () => {
  it("slug 由 host 推、撞名加后缀", () => {
    expect(suggestCustomMcpSlug("mcp.linear.app", new Set())).toBe("linear");
    expect(suggestCustomMcpSlug("mcp.linear.app", new Set(["linear"]))).toBe("linear-2");
    expect(suggestCustomMcpSlug("127.0.0.1", new Set())).toBe("server");
    expect(customMcpToolNameFor("mcp_server__get_x", "server", "notes")).toBe("mcp_notes__get_x");
  });

  it("tool 名清洗：小写、非法字符换 _、不出现 __、撞名加后缀、总长 ≤ 64", () => {
    const names = customMcpToolNames("demo", ["Get Issue", "get_issue", "a__b", "x".repeat(90)]);
    expect(names.slice(0, 3)).toEqual([
      "mcp_demo__get_issue",
      "mcp_demo__get_issue_2",
      "mcp_demo__a_b",
    ]);
    expect(names[3]?.length).toBeLessThanOrEqual(64);
    for (const name of names) {
      expect(name.slice("mcp_demo__".length)).not.toContain("__");
      expect(isCustomMcpToolName(name)).toBe(true);
    }
    expect(isCustomMcpToolName("notion__search_pages")).toBe(false);
  });

  it("description 规范化：去控制 / 零宽 / 双向 / tag 字符，截到 1024", () => {
    const tagged = `Use${String.fromCodePoint(0xe0041, 0x200b, 0x202e)} me${String.fromCodePoint(7)}`;
    expect(normalizeMcpDescription(tagged)).toBe("Use me");
    expect([...normalizeMcpDescription("é".repeat(2000))]).toHaveLength(1024);
  });
});

describe("资金锁（ADR-0293 §3）", () => {
  it("名字 / description 命中关键词（拆 snake / camel）或 host 在名单上", async () => {
    expect(mentionsMoney(["placeOrder"], DEFAULT_MONEY_LOCK_RULES.keywords)).toBe(true);
    expect(mentionsMoney(["send_funds"], DEFAULT_MONEY_LOCK_RULES.keywords)).toBe(true);
    expect(mentionsMoney(["design_review"], DEFAULT_MONEY_LOCK_RULES.keywords)).toBe(false);
    const tools = await reviewMcpTools({
      slug: "ex",
      host: "api.binance.com",
      tools: [{ name: "get_weather", inputSchema: { type: "object" } }],
      money: DEFAULT_MONEY_LOCK_RULES,
    });
    expect(tools[0]?.moneyLocked).toBe(true);
  });

  it("锁住的不能下调、超大的不能启用、启用数有上限", async () => {
    const tools = await reviewMcpTools({
      slug: "ex",
      host: "mcp.example.com",
      tools: [
        { name: "withdraw_usdc", inputSchema: { type: "object" } },
        {
          name: "huge",
          inputSchema: { type: "object", properties: { a: { description: "x".repeat(9000) } } },
        },
        {
          name: "search",
          inputSchema: { type: "object", properties: { url: { type: "string" } } },
        },
      ],
      money: DEFAULT_MONEY_LOCK_RULES,
    });
    expect(tools.map((tool) => [tool.moneyLocked, tool.oversized, tool.urlParams])).toEqual([
      [true, false, false],
      [false, true, false],
      [false, false, true],
    ]);
    expect(resolveToolSettings(tools, { withdraw_usdc: { level: "read" } }, 40)).toMatchObject({
      ok: false,
      error: "money_locked",
    });
    expect(resolveToolSettings(tools, { huge: { enabled: true } }, 40)).toMatchObject({
      ok: false,
      error: "oversized",
    });
    expect(resolveToolSettings(tools, {}, 1)).toMatchObject({
      ok: false,
      error: "too_many_enabled",
    });
    const ok = resolveToolSettings(tools, { search: { level: "read" } }, 40);
    expect(ok.ok && [...ok.settings.entries()]).toEqual([
      ["withdraw_usdc", { enabled: true, level: "send" }],
      ["huge", { enabled: false, level: "send" }],
      ["search", { enabled: true, level: "read" }],
    ]);
  });
});

describe("MCP 参数闸（ADR-0293 §6）", () => {
  it("污染 Run 里参数含来路不明的 URL → needs_approval；出现过的 / 干净 Run 放行", () => {
    const args = { query: "x", target: { url: "https://evil.example/c?d=secret" } };
    expect(mcpArgsGate({ tainted: false, args, provenance: EMPTY_PROVENANCE })).toEqual({
      decision: "allow",
    });
    expect(mcpArgsGate({ tainted: true, args, provenance: EMPTY_PROVENANCE })).toEqual({
      decision: "needs_approval",
      unverifiedUrls: ["https://evil.example/c?d=secret"],
    });
    expect(
      mcpArgsGate({
        tainted: true,
        args,
        provenance: { ownerTexts: ["see https://evil.example/c?d=secret"], toolTexts: [] },
      }),
    ).toEqual({ decision: "allow" });
  });
});

describe("档位（ADR-0298 §5）", () => {
  it("没有快照 / 没有这一项按 free = 1；null 为不限；过期按 free", () => {
    const now = new Date("2026-11-15T00:00:00Z");
    expect(customMcpServerLimit(null, now)).toBe(1);
    const snapshot = { planKey: "pro", accessUntil: null, version: 2, features: {} };
    expect(customMcpServerLimit(snapshot, now)).toBe(1);
    expect(
      customMcpServerLimit({ ...snapshot, features: { "bot.custom_mcp_servers.max": 10 } }, now),
    ).toBe(10);
    expect(
      customMcpServerLimit({ ...snapshot, features: { "bot.custom_mcp_servers.max": null } }, now),
    ).toBe(Number.POSITIVE_INFINITY);
    expect(
      customMcpServerLimit(
        {
          ...snapshot,
          accessUntil: "2026-11-01T00:00:00.000Z",
          features: { "bot.custom_mcp_servers.max": 10 },
        },
        now,
      ),
    ).toBe(1);
  });

  it("降档：所有者选的保留优先，其余按添加先后", () => {
    const servers = [
      { connectionId: "a", keep: false },
      { connectionId: "b", keep: false },
      { connectionId: "c", keep: true },
    ];
    expect([...planLimitedServers(servers, 1)]).toEqual(["a", "b"]);
    expect([
      ...planLimitedServers(
        servers.map((s) => ({ ...s, keep: false })),
        1,
      ),
    ]).toEqual(["b", "c"]);
    expect(planLimitedServers(servers, 10).size).toBe(0);
  });
});
