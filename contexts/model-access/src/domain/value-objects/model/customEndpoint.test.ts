import { describe, expect, it } from "vitest";

import { checkEndpointUrl, endpointNameOf } from "./customEndpoint";

describe("checkEndpointUrl：自定义端点地址校验（ADR-0241 §4）", () => {
  it.each([
    ["https://api.example.com/v1", "https://api.example.com/v1", "api.example.com"],
    ["  https://API.Example.com/v1/  ", "https://api.example.com/v1", "api.example.com"],
    ["https://openrouter.ai/api/v1", "https://openrouter.ai/api/v1", "openrouter.ai"],
    ["https://llm.example.com:8443/v1", "https://llm.example.com:8443/v1", "llm.example.com"],
    ["https://llm.example.com", "https://llm.example.com", "llm.example.com"],
    ["https://llm.example.com./v1", "https://llm.example.com/v1", "llm.example.com"],
  ])("%j 通过，规范化为 %j", (raw, baseUrl, host) => {
    expect(checkEndpointUrl(raw)).toEqual({ ok: true, baseUrl, host });
  });

  it.each([
    ["http://api.example.com/v1", "not_https"],
    ["ftp://api.example.com", "not_https"],
    ["api.example.com/v1", "malformed"],
    ["", "malformed"],
    ["https://user:pass@api.example.com", "malformed"],
    ["https://api.example.com/v1?x=1", "malformed"],
    ["https://api.example.com/v1#frag", "malformed"],
    // IP 字面量：含平台不挡的 Cloudflare 自己的 IP，以及十进制 / 十六进制 / IPv6 写法
    ["https://1.1.1.1/v1", "ip_literal"],
    ["https://127.0.0.1", "ip_literal"],
    ["https://169.254.169.254/latest", "ip_literal"],
    ["https://2130706433", "ip_literal"],
    ["https://0x7f000001", "ip_literal"],
    ["https://[::1]/v1", "ip_literal"],
    ["https://[fd00::1]", "ip_literal"],
    // 明显的内网名
    ["https://localhost:8080", "internal_host"],
    ["https://intranet/v1", "internal_host"],
    ["https://api.localhost", "internal_host"],
    ["https://printer.local", "internal_host"],
    ["https://metadata.google.internal", "internal_host"],
    ["https://nas.home.arpa", "internal_host"],
    ["https://llm.corp", "internal_host"],
    ["https://localhost.", "internal_host"],
  ])("%j 拒绝：%s", (raw, reason) => {
    expect(checkEndpointUrl(raw)).toEqual({ ok: false, reason });
  });

  it("超长地址拒绝", () => {
    expect(checkEndpointUrl(`https://a.example.com/${"x".repeat(2100)}`)).toEqual({
      ok: false,
      reason: "malformed",
    });
  });
});

describe("endpointNameOf", () => {
  it("没填 / 空白 → 域名；填了取修剪后的名字", () => {
    expect(endpointNameOf(undefined, "llm.example.com")).toBe("llm.example.com");
    expect(endpointNameOf("   ", "llm.example.com")).toBe("llm.example.com");
    expect(endpointNameOf("  My LLM ", "llm.example.com")).toBe("My LLM");
  });
});
