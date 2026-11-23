/**
 * 线上套件的网络判据（只读 / 环境）——live-parity 与 deployed-smoke 共用同一份。
 *
 * 两个前缀是分诊入口（`e2e/README.md`「失败前缀」）：
 * - `READ_ONLY_VIOLATION`：匿名只读套件意外触发了 `/exchange` 写接口。
 * - `ENVIRONMENT_MISMATCH`：套件串到了另一张网，或根本没观测到目标网的数据源。
 *
 * 判据留在这里而不是各 spec 内联：新增一层只读套件时，「怎么算越界」只该有一处定义。
 */

export interface AuditedRequest {
  readonly method: string;
  readonly url: string;
}

export type ReadNetwork = "testnet" | "mainnet";

/** 路径以 `/exchange` 结尾的 HL 写接口请求；只认 path，不认 host（防 `*.hyperliquid*.xyz` 变体漏网）。 */
export function exchangeRequestIn(requests: readonly AuditedRequest[]): AuditedRequest | undefined {
  return requests.find(({ url }) => {
    try {
      return new URL(url).pathname.endsWith("/exchange");
    } catch {
      return false;
    }
  });
}

export function hostnamesOf(
  requests: readonly AuditedRequest[],
  websocketUrls: readonly string[],
): string[] {
  const urls = [...requests.map(({ url }) => url), ...websocketUrls];
  return urls.flatMap((url) => {
    try {
      return [new URL(url).hostname];
    } catch {
      return [];
    }
  });
}

function isTestnetHost(host: string): boolean {
  return host.endsWith("hyperliquid-testnet.xyz");
}

function isMainnetHost(host: string): boolean {
  return (
    host === "api.hyperliquid.xyz" ||
    host === "api-ui.hyperliquid.xyz" ||
    host === "app.hyperliquid.xyz"
  );
}

/**
 * 两张网共用的 HL host：网络写在 path 里（`stats-data.hyperliquid.xyz/<Mainnet|Testnet>/…`），
 * 光看 host 判不出串网，宽口径下也不算。
 */
const NETWORK_NEUTRAL_HL_HOSTS: ReadonlySet<string> = new Set(["stats-data.hyperliquid.xyz"]);

/** 宽口径的 mainnet HL host：`hyperliquid.xyz` 及其任意子域（如 `rpc.hyperliquid.xyz`），网络中立 host 除外。 */
function isAnyMainnetHlHost(host: string): boolean {
  if (NETWORK_NEUTRAL_HL_HOSTS.has(host)) return false;
  return host === "hyperliquid.xyz" || host.endsWith(".hyperliquid.xyz");
}

/**
 * 串网判据的附加口径。默认（不传）只认 HL 的三个 mainnet 主 host——live-parity 的官方参照页也走这条判据，
 * 它会访问哪些 `*.hyperliquid.xyz` 子域没有逐一实测，宽口径不对它开。
 */
export interface WrongNetworkPolicy {
  /** 额外算串网的 host（例：testnet 目标下的 Sigla mainnet 后端 `api.sigla.pro` / `bot.sigla.pro`）。 */
  readonly foreignHosts?: readonly string[];
  /** testnet 套件：任意 `*.hyperliquid.xyz` mainnet 子域都算串网（网络中立的 stats-data 除外）。 */
  readonly anyMainnetHlSubdomain?: boolean;
}

/** 观测到的不属于目标网的 host（串网）；没有则返回 undefined。 */
export function wrongNetworkHost(
  hostnames: readonly string[],
  network: ReadNetwork,
  policy: WrongNetworkPolicy = {},
): string | undefined {
  const foreign = new Set(policy.foreignHosts ?? []);
  return hostnames.find((host) => {
    if (foreign.has(host)) return true;
    if (network === "mainnet") return isTestnetHost(host);
    return policy.anyMainnetHlSubdomain === true ? isAnyMainnetHlHost(host) : isMainnetHost(host);
  });
}

/** 是否至少观测到一个目标网的 HL host（页面真的连上了这张网）。 */
export function hasExpectedNetworkHost(
  hostnames: readonly string[],
  network: ReadNetwork,
): boolean {
  return hostnames.some((host) =>
    network === "testnet" ? isTestnetHost(host) : isMainnetHost(host),
  );
}

export function wrongNetworkMessage(
  target: string,
  network: ReadNetwork,
  host: string | undefined,
): string {
  return `ENVIRONMENT_MISMATCH: ${target} 在 ${network} 读套件请求到了 ${host ?? ""}`;
}

export function missingNetworkMessage(target: string, network: ReadNetwork): string {
  return `ENVIRONMENT_MISMATCH: ${target} 未观察到 Hyperliquid ${network} 请求`;
}

export function readOnlyViolationMessage(
  target: string,
  request: AuditedRequest | undefined,
): string {
  return `READ_ONLY_VIOLATION: ${target} 匿名只读套件触发了 ${request?.method ?? ""} ${
    request?.url ?? ""
  }`;
}
