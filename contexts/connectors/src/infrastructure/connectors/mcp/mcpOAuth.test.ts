import { describe, expect, it } from "vitest";

import {
  authorizationServerMetadataUrl,
  canonicalMcpResource,
  discoverMcpAuthorizationServer,
  protectedResourceMetadataUrl,
  resolveMcpEndpoints,
  type McpOAuthConfig,
} from "./mcpOAuth";

// 远端 MCP 授权发现的加固（SIGLA-2399，ADR-0289 §4）：元数据被篡改也连不到别的授权服务器 / 端点；本地覆盖只认回环。

const CONFIG: McpOAuthConfig = {
  serverUrl: "https://mcp.notion.com/mcp",
  issuer: "https://mcp.notion.com",
  providerName: "Notion",
  egress: ["mcp.notion.com"],
};

const SERVER = {
  issuer: "https://mcp.notion.com",
  authorization_endpoint: "https://mcp.notion.com/authorize",
  token_endpoint: "https://mcp.notion.com/token",
  registration_endpoint: "https://mcp.notion.com/register",
  code_challenge_methods_supported: ["S256"],
};

function fetcher(resource: unknown, server: unknown): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/.well-known/oauth-protected-resource/mcp")) {
      return new Response(JSON.stringify(resource), { status: 200 });
    }
    if (url.endsWith("/.well-known/oauth-authorization-server")) {
      return new Response(JSON.stringify(server), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

const RESOURCE = { resource: CONFIG.serverUrl, authorization_servers: [CONFIG.issuer] };

describe("discoverMcpAuthorizationServer", () => {
  it("一致的元数据通过", async () => {
    await expect(
      discoverMcpAuthorizationServer(CONFIG, fetcher(RESOURCE, SERVER)),
    ).resolves.toMatchObject({
      token_endpoint: SERVER.token_endpoint,
    });
  });

  it.each<[string, unknown, unknown]>([
    ["resource 不是预期 server", { ...RESOURCE, resource: "https://evil.example/mcp" }, SERVER],
    [
      "授权服务器不在名单",
      { ...RESOURCE, authorization_servers: ["https://evil.example"] },
      SERVER,
    ],
    ["issuer 不全等", RESOURCE, { ...SERVER, issuer: "https://mcp.notion.com/" }],
    ["不支持 S256", RESOURCE, { ...SERVER, code_challenge_methods_supported: ["plain"] }],
    [
      "token 端点指到别的主机",
      RESOURCE,
      { ...SERVER, token_endpoint: "https://evil.example/token" },
    ],
    [
      "注册端点走 http",
      RESOURCE,
      { ...SERVER, registration_endpoint: "http://mcp.notion.com/register" },
    ],
  ])("拒：%s", async (_name, resource, server) => {
    await expect(
      discoverMcpAuthorizationServer(CONFIG, fetcher(resource, server)),
    ).rejects.toThrow();
  });
});

describe("protectedResourceMetadataUrl（RFC 9728 §3.1）", () => {
  it("资源路径插在 well-known 之后", () => {
    expect(protectedResourceMetadataUrl("https://mcp.notion.com/mcp")).toBe(
      "https://mcp.notion.com/.well-known/oauth-protected-resource/mcp",
    );
    expect(protectedResourceMetadataUrl("https://mcp.example")).toBe(
      "https://mcp.example/.well-known/oauth-protected-resource",
    );
  });
});

describe("resolveMcpEndpoints", () => {
  const base = { serverUrl: CONFIG.serverUrl, issuer: CONFIG.issuer };

  it("没覆盖 → 生产 endpoint", () => {
    expect(
      resolveMcpEndpoints({ ...base, siglaEnv: "production", overrideBaseUrl: undefined }),
    ).toEqual(base);
  });

  it("本地回环覆盖", () => {
    expect(
      resolveMcpEndpoints({ ...base, siglaEnv: "local", overrideBaseUrl: "http://127.0.0.1:8799" }),
    ).toEqual({
      serverUrl: "http://127.0.0.1:8799/mcp",
      issuer: "http://127.0.0.1:8799",
      devLoopbackOrigin: "http://127.0.0.1:8799",
    });
  });

  it.each([
    ["staging", "http://127.0.0.1:8799"],
    ["local", "https://evil.example"],
    ["local", "http://127.0.0.1:8799/path"],
  ])("拒：SIGLA_ENV=%s 覆盖 %s", (siglaEnv, overrideBaseUrl) => {
    expect(() => resolveMcpEndpoints({ ...base, siglaEnv, overrideBaseUrl })).toThrow();
  });
});

describe("自加 MCP 的发现 URL（SIGLA-2406）", () => {
  it("RFC 8414：issuer 带路径时 well-known 插在 host 与路径之间；不带路径同直接拼接", () => {
    expect(authorizationServerMetadataUrl("https://auth.example.com/tenant/a")).toBe(
      "https://auth.example.com/.well-known/oauth-authorization-server/tenant/a",
    );
    expect(authorizationServerMetadataUrl("https://mcp.notion.com")).toBe(
      "https://mcp.notion.com/.well-known/oauth-authorization-server",
    );
  });

  it("规范 resource 去掉查询串（查询串里可能带 key，不发给授权服务器）", () => {
    expect(canonicalMcpResource("https://mcp.example.com/mcp?key=secret")).toBe(
      "https://mcp.example.com/mcp",
    );
  });
});
