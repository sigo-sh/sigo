import { describe, expect, it } from "vitest";

import { checkEgress, type EgressPolicy } from "./egressPolicy";

// 出网拒绝名单（SIGLA-2391，ADR-0288 §8）：先拒后放——即使清单把这些主机写进 `egress` 也拒。
const POLICY: EgressPolicy = {
  allowHosts: [
    "www.googleapis.com",
    // 故意把各类危险主机塞进白名单：拒绝名单必须优先。
    "localhost",
    "metadata.google.internal",
    "api.sigla.pro",
    "api.hyperliquid.xyz",
  ],
};

describe("checkEgress", () => {
  it("白名单里的 https 主机放行", () => {
    expect(
      checkEgress("https://www.googleapis.com/calendar/v3/users/me/calendarList", POLICY),
    ).toEqual({ ok: true });
  });

  it.each([
    ["IPv4 字面量", "https://8.8.8.8/x", "ip_literal"],
    ["回环 IPv4", "https://127.0.0.1/x", "ip_literal"],
    ["十进制 IPv4（URL 规范化后仍是字面量）", "https://2130706433/x", "ip_literal"],
    ["十六进制 IPv4", "https://0x7f.0.0.1/x", "ip_literal"],
    ["IPv6 回环", "https://[::1]/x", "ip_literal"],
    ["IPv4 映射 IPv6", "https://[::ffff:169.254.169.254]/x", "ip_literal"],
    ["私网 10/8", "https://10.0.0.1/x", "ip_literal"],
    ["私网 192.168/16", "https://192.168.1.1/x", "ip_literal"],
    ["链路本地 / 云 metadata IP", "https://169.254.169.254/latest/meta-data", "ip_literal"],
    ["localhost", "https://localhost/x", "local_host"],
    ["*.localhost", "https://api.localhost/x", "local_host"],
    [".local", "https://printer.local/x", "local_host"],
    [".internal", "https://db.corp.internal/x", "local_host"],
    ["单标签主机", "https://intranet/x", "local_host"],
    ["GCP metadata 主机名", "https://metadata.google.internal/x", "metadata_host"],
    ["metadata 短名", "https://metadata/x", "metadata_host"],
    ["Sigla 自家域", "https://api.sigla.pro/me", "sigla_host"],
    ["Sigla 根域", "https://sigla.pro/", "sigla_host"],
    ["Sigla bot 域", "https://bot.testnet.sigla.pro/connections", "sigla_host"],
    ["HL mainnet 写端点", "https://api.hyperliquid.xyz/exchange", "venue_host"],
    ["HL testnet 写端点", "https://api.hyperliquid-testnet.xyz/exchange", "venue_host"],
    ["Polymarket 下单", "https://clob.polymarket.com/order", "venue_host"],
    ["http 明文", "http://www.googleapis.com/x", "not_https"],
    ["URL 带凭据", "https://user:pass@www.googleapis.com/x", "credentials_in_url"],
    ["非白名单主机", "https://evil.example/x", "not_allowlisted"],
    ["白名单主机的子域", "https://evil.www.googleapis.com/x", "not_allowlisted"],
    ["白名单主机加端口", "https://www.googleapis.com:8443/x", "not_allowlisted"],
    ["不是 URL", "not a url", "invalid_url"],
  ])("拒：%s", (_label, url, reason) => {
    expect(checkEgress(url, POLICY)).toEqual({ ok: false, reason });
  });

  it("本地替身 origin 只按全等放行，不放宽别的回环地址", () => {
    const local: EgressPolicy = { allowHosts: [], devLoopbackOrigin: "http://127.0.0.1:8798" };
    expect(checkEgress("http://127.0.0.1:8798/www/calendar/v3/x", local)).toEqual({ ok: true });
    expect(checkEgress("http://127.0.0.1:8799/x", local)).toEqual({
      ok: false,
      reason: "not_https",
    });
    expect(checkEgress("https://127.0.0.1:8798/x", local)).toEqual({
      ok: false,
      reason: "ip_literal",
    });
  });
});
