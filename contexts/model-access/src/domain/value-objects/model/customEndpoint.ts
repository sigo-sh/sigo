// 自定义端点（ADR-0241 §4，SIGLA-1996）：用户填的 OpenAI Chat Completions 兼容地址。校验函数只走 `/server` 门（用到 `URL.hostname`，RN 没实现）；上限常量零依赖，也经 `.` 门给表单用。
//
// 地址校验只做词法判定，不解析 DNS：解析到内网的域名由 Workers 平台在连接那一刻挡（530 / 1016，SIGLA-1987 §4），校验这一步只负责给出
// 明确错误，以及挡住平台不挡的 Cloudflare 自己的 IP（如 `1.1.1.1`）。

/** 一个端点最多选几个模型：每个都要单独验活，保存一次的耗时随它线性增长。 */
export const CUSTOM_ENDPOINT_MAX_MODELS = 10;
export const CUSTOM_ENDPOINT_NAME_MAX = 64;
export const CUSTOM_ENDPOINT_BASE_URL_MAX = 2048;
/** 模型 id 长度上限（与凭证 / 槽的模型 id 校验同值）。 */
export const CUSTOM_ENDPOINT_MODEL_ID_MAX = 128;

/** 自定义端点凭证的端点部分。`baseUrl` 已规范化（无末尾斜杠），模型调用发到 `${baseUrl}/chat/completions`。 */
export interface CustomEndpoint {
  readonly name: string;
  readonly baseUrl: string;
  /** 用户选的模型 id，按选择顺序，非空、去重。 */
  readonly models: readonly string[];
}

/** 地址不能用的原因：不是 https / 带账号密码、查询串或片段 / IP 字面量 / 内网名。 */
export type EndpointUrlRejection = "not_https" | "malformed" | "ip_literal" | "internal_host";

export type EndpointUrlCheck =
  | { readonly ok: true; readonly baseUrl: string; readonly host: string }
  | { readonly ok: false; readonly reason: EndpointUrlRejection };

/**
 * 明显的内网名后缀：单标签名（无点）另判。`.test` / `.example` / `.invalid` / `.localhost` 是 RFC 2606 / 6761 保留名，`.local` 是 mDNS，
 * `.home.arpa` 是 RFC 8375 家庭网络，其余是常见的企业内网约定。
 */
const INTERNAL_SUFFIXES = [
  "localhost",
  "local",
  "localdomain",
  "internal",
  "intranet",
  "lan",
  "home",
  "corp",
  "private",
  "home.arpa",
  "test",
  "example",
  "invalid",
  "onion",
] as const;

/** WHATWG URL 已把十进制 / 十六进制 / 八进制 IPv4 规范成点分十进制，IPv6 带方括号。 */
function isIpLiteral(hostname: string): boolean {
  return hostname.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);
}

function isInternalHost(hostname: string): boolean {
  if (!hostname.includes(".")) return true;
  return INTERNAL_SUFFIXES.some((suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`));
}

/**
 * 校验并规范化 Base URL：只允许 HTTPS，拒绝 IP 字面量和明显的内网名，允许非标准端口（ADR-0241 §4）。规范化 = 小写域名、去掉末尾斜杠，路径保留
 *（如 `https://openrouter.ai/api/v1`）。
 */
export function checkEndpointUrl(raw: string): EndpointUrlCheck {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > CUSTOM_ENDPOINT_BASE_URL_MAX)
    return { ok: false, reason: "malformed" };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "not_https" };
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "")
    return { ok: false, reason: "malformed" };
  // 末尾的点（`example.com.`）是同一个名字，去掉后再判，免得绕过后缀表
  const hostname = url.hostname.replace(/\.$/, "");
  if (hostname.length === 0) return { ok: false, reason: "malformed" };
  if (isIpLiteral(hostname)) return { ok: false, reason: "ip_literal" };
  if (isInternalHost(hostname)) return { ok: false, reason: "internal_host" };
  const port = url.port === "" ? "" : `:${url.port}`;
  const path = url.pathname.replace(/\/+$/, "");
  return { ok: true, baseUrl: `https://${hostname}${port}${path}`, host: hostname };
}

/** 端点名缺省 = 域名（ADR-0241 §4 的表单「名称可选」）。 */
export function endpointNameOf(name: string | undefined, host: string): string {
  const trimmed = name?.trim() ?? "";
  return trimmed.length > 0 ? trimmed.slice(0, CUSTOM_ENDPOINT_NAME_MAX) : host;
}
