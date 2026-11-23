// connector 出网边界（ADR-0288 §8，SIGLA-2391）：`ConnectorHttp` 每一跳（含重定向）发请求前都过这里。纯函数，表驱动测试。
// 先拒后放：拒绝名单命中的，即使在清单 `egress` 里也拒——清单写错（或将来自加 MCP 填了内网地址）不能把内网放出去。

export type EgressVerdict =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason:
        | "invalid_url"
        | "not_https"
        | "credentials_in_url"
        | "ip_literal"
        | "local_host"
        | "metadata_host"
        | "sigla_host"
        | "venue_host"
        | "not_allowlisted";
    };

export interface EgressPolicy {
  /** 清单 `egress`：裸主机名，全等比对（不放子域）。 */
  readonly allowHosts: readonly string[];
  /**
   * 仅本地开发（`SIGLA_ENV=local`）：指向本机替身的那一个 origin（`http://127.0.0.1:<port>`），按 origin 全等放行、跳过 https 与
   * 回环地址两条拒绝。部署环境的配置解析拒绝任何覆盖（`apps/bot/src/platform/googleOAuth.ts`），这里只认调用方显式给的这一个值。
   */
  readonly devLoopbackOrigin?: string;
}

/** 云 metadata 端点的主机名（IP 字面量另由 `ip_literal` 拒）。 */
const METADATA_HOSTS = new Set([
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "instance-data.ec2.internal",
  "metadata.azure.com",
  "metadata.tencentyun.com",
]);

/** Sigla 自家域：connector 不得借所有者凭据回打 Sigla 自己的 API（SSRF 绕过会话边界）。 */
const SIGLA_DOMAINS = ["sigla.pro", "sigla.dev", "siglalab.com"];

/**
 * venue 写端点所在主机（ADR-0288 §8）：资金写只能经 venue 写管线，connector 出网一律拒。HL 的 `/exchange` 与 `/info` 同主机，
 * 整机拒；Polymarket 下单 / relayer 同理。
 */
const VENUE_HOSTS = [
  "api.hyperliquid.xyz",
  "api.hyperliquid-testnet.xyz",
  "clob.polymarket.com",
  "relayer-v2.polymarket.com",
];

const LOCAL_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home.arpa", ".intranet"];

export function checkEgress(url: string, policy: EgressPolicy): EgressVerdict {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return { ok: false, reason: "credentials_in_url" };
  }
  if (policy.devLoopbackOrigin !== undefined && parsed.origin === policy.devLoopbackOrigin) {
    return { ok: true };
  }
  if (parsed.protocol !== "https:") return { ok: false, reason: "not_https" };
  // WHATWG URL 已把十进制 / 十六进制 / 八进制 IPv4 写法规范成点分（`https://2130706433` → `127.0.0.1`），IPv6 带方括号。
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (isIpLiteral(host)) return { ok: false, reason: "ip_literal" };
  if (METADATA_HOSTS.has(host)) return { ok: false, reason: "metadata_host" };
  if (
    host === "localhost" ||
    !host.includes(".") ||
    LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    return { ok: false, reason: "local_host" };
  }
  if (SIGLA_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
    return { ok: false, reason: "sigla_host" };
  }
  if (VENUE_HOSTS.includes(host)) return { ok: false, reason: "venue_host" };
  if (parsed.port !== "") return { ok: false, reason: "not_allowlisted" };
  return policy.allowHosts.includes(host) ? { ok: true } : { ok: false, reason: "not_allowlisted" };
}

function isIpLiteral(host: string): boolean {
  return host.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":");
}
