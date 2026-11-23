import BigNumber from "bignumber.js";
import { z } from "zod";

import { safeBN } from "@sigla/shared-kernel/server";

// 云电脑出网判定（ADR-0256 §1–§3、§7，规格 `docs/bot/computer.md`「出网」）。容器 `enableInternet: false`，全部 HTTP(S) 出网经
// 出网 Worker（apps/bot `ComputerEgress`），它对每个请求问这里：
// 1. 配置读不到（KV 读失败 / `computer` 或 `computer.egress` 形状不对）→ 全拒（fail-closed）；
// 2. 拒绝清单优先于白名单：Sigla 自家 API、公共链 RPC、venue 写端点（HL `/exchange`、Polymarket 下单 / 撤单），任何方法都拒；
// 3. 白名单按 (host, path, method) 放行；方法只认 GET / HEAD / POST，POST 只能登记在精确路径上（如 HL `POST /info`），
//    其余写方法（PUT / PATCH / DELETE …）与未登记的 POST 一律拒——这样关掉上传通道；
// 4. 放行的请求再过 (所有者, host) 令牌桶。
// 白名单 / 拒绝清单 / 令牌桶存 KV `BOT_CONFIG.computer.egress`，代码缺省 + KV 覆盖：`allow` 整体替换缺省、`deny` 只能在缺省上
// 追加（拒绝清单是硬闸，运营改 KV 也去不掉 Sigla / RPC / venue 写端点）、`buckets` 按名覆盖。

export type ComputerEgressMethod = "GET" | "HEAD" | "POST";

/** 令牌的计量单位：普通请求 1 个 / 次；HL `/info` 按官方 weight 计（见 `hlInfoWeightOf`）。 */
export type ComputerEgressBucketUnit = "request" | "hl_info_weight";

export interface ComputerEgressBucket {
  /** 桶容量（允许的突发上限）。 */
  readonly capacity: number;
  /** 每分钟回填的令牌数。 */
  readonly refillPerMinute: number;
  readonly unit: ComputerEgressBucketUnit;
}

export interface ComputerEgressAllowRule {
  /** 精确主机名，或 `*.example.com`（只配子域、不配 apex）。 */
  readonly host: string;
  /** 精确路径，或以 `/*` 结尾的前缀（`/api/*` 配 `/api` 与 `/api/…`；`/*` 配全部）。 */
  readonly paths: readonly string[];
  readonly methods: readonly ComputerEgressMethod[];
  /** 计入哪个令牌桶（`buckets` 的键）；同一所有者同一 host 一只桶。 */
  readonly bucket: string;
}

export interface ComputerEgressDenyRule {
  readonly host: string;
  readonly paths: readonly string[];
}

export interface ComputerEgressPolicy {
  readonly allow: readonly ComputerEgressAllowRule[];
  readonly deny: readonly ComputerEgressDenyRule[];
  readonly buckets: Readonly<Record<string, ComputerEgressBucket>>;
}

const READ = ["GET", "HEAD"] as const satisfies readonly ComputerEgressMethod[];

/**
 * HL `/info` 的单所有者预算：120 weight / 分钟、突发 120——HL REST 按 IP 聚合 1200 weight / 分钟
 *（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits>），云电脑出网 IP 由多个所有者
 * 共用，单个所有者只拿 1/10，避免把共享 IP 打进 HL 限流连累所有人（ADR-0256 §7）。折合每分钟 60 次轻请求（weight 2）或 6 次
 * 一般请求（weight 20）。运营可经 KV `computer.egress.buckets.hl_info` 调。
 */
export const DEFAULT_HL_INFO_BUCKET: ComputerEgressBucket = {
  capacity: 120,
  refillPerMinute: 120,
  unit: "hl_info_weight",
};

export const DEFAULT_COMPUTER_EGRESS_BUCKETS: Readonly<Record<string, ComputerEgressBucket>> = {
  /** 包仓库：`pip install` / `npm install` 一次就是几十到几百个请求。 */
  packages: { capacity: 600, refillPerMinute: 600, unit: "request" },
  hl_info: DEFAULT_HL_INFO_BUCKET,
  /** Polymarket 只读接口。 */
  venue_read: { capacity: 60, refillPerMinute: 60, unit: "request" },
  /** 公开行情接口。 */
  market: { capacity: 60, refillPerMinute: 60, unit: "request" },
};

/** 白名单缺省（ADR-0256 §1 三类）。路径之外一律拒。 */
export const DEFAULT_COMPUTER_EGRESS_ALLOW: readonly ComputerEgressAllowRule[] = [
  // 包仓库（GET / HEAD）
  { host: "registry.npmjs.org", paths: ["/*"], methods: READ, bucket: "packages" },
  { host: "pypi.org", paths: ["/*"], methods: READ, bucket: "packages" },
  { host: "files.pythonhosted.org", paths: ["/*"], methods: READ, bucket: "packages" },
  { host: "raw.githubusercontent.com", paths: ["/*"], methods: READ, bucket: "packages" },
  { host: "codeload.github.com", paths: ["/*"], methods: READ, bucket: "packages" },
  { host: "deb.debian.org", paths: ["/*"], methods: READ, bucket: "packages" },
  { host: "security.debian.org", paths: ["/*"], methods: READ, bucket: "packages" },
  // venue 只读：HL `POST /info`（两网）；Polymarket gamma / data / CLOB 只读 GET
  { host: "api.hyperliquid.xyz", paths: ["/info"], methods: ["POST"], bucket: "hl_info" },
  { host: "api.hyperliquid-testnet.xyz", paths: ["/info"], methods: ["POST"], bucket: "hl_info" },
  { host: "gamma-api.polymarket.com", paths: ["/*"], methods: ["GET"], bucket: "venue_read" },
  { host: "data-api.polymarket.com", paths: ["/*"], methods: ["GET"], bucket: "venue_read" },
  { host: "clob.polymarket.com", paths: ["/*"], methods: ["GET"], bucket: "venue_read" },
  // 公开行情（GET / HEAD）
  { host: "api.coingecko.com", paths: ["/api/v3/*"], methods: READ, bucket: "market" },
  { host: "api.llama.fi", paths: ["/*"], methods: READ, bucket: "market" },
  { host: "coins.llama.fi", paths: ["/*"], methods: READ, bucket: "market" },
  { host: "yields.llama.fi", paths: ["/*"], methods: READ, bucket: "market" },
  { host: "stablecoins.llama.fi", paths: ["/*"], methods: READ, bucket: "market" },
  { host: "api.binance.com", paths: ["/api/v3/*"], methods: READ, bucket: "market" },
  { host: "data-api.binance.vision", paths: ["/api/v3/*"], methods: READ, bucket: "market" },
  {
    host: "fapi.binance.com",
    paths: ["/fapi/v1/*", "/futures/data/*"],
    methods: READ,
    bucket: "market",
  },
  {
    host: "www.okx.com",
    paths: ["/api/v5/market/*", "/api/v5/public/*"],
    methods: READ,
    bucket: "market",
  },
  { host: "api.bybit.com", paths: ["/v5/market/*"], methods: READ, bucket: "market" },
  { host: "api.exchange.coinbase.com", paths: ["/products/*"], methods: READ, bucket: "market" },
];

const WHOLE_HOST = ["/*"];

/** 拒绝清单缺省（ADR-0256 §2–§3）：优先于白名单，任何方法都拒；KV 只能往上加。 */
export const DEFAULT_COMPUTER_EGRESS_DENY: readonly ComputerEgressDenyRule[] = [
  // Sigla 自家 API（云电脑没有用户会话，开放只多一个攻击面）
  { host: "sigla.pro", paths: WHOLE_HOST },
  { host: "*.sigla.pro", paths: WHOLE_HOST },
  // venue 写端点
  { host: "api.hyperliquid.xyz", paths: ["/exchange/*"] },
  { host: "api.hyperliquid-testnet.xyz", paths: ["/exchange/*"] },
  {
    host: "clob.polymarket.com",
    paths: ["/order/*", "/orders/*", "/cancel-all/*", "/cancel-market-orders/*"],
  },
  // 公共链 RPC（`eth_sendRawTransaction` 一类就是写操作；HyperEVM RPC 在 rpc.hyperliquid*.xyz）
  { host: "rpc.hyperliquid.xyz", paths: WHOLE_HOST },
  { host: "rpc.hyperliquid-testnet.xyz", paths: WHOLE_HOST },
  { host: "*.infura.io", paths: WHOLE_HOST },
  { host: "*.alchemy.com", paths: WHOLE_HOST },
  { host: "*.quiknode.pro", paths: WHOLE_HOST },
  { host: "rpc.ankr.com", paths: WHOLE_HOST },
  { host: "*.publicnode.com", paths: WHOLE_HOST },
  { host: "*.llamarpc.com", paths: WHOLE_HOST },
  { host: "*.drpc.org", paths: WHOLE_HOST },
  { host: "cloudflare-eth.com", paths: WHOLE_HOST },
  { host: "polygon-rpc.com", paths: WHOLE_HOST },
  { host: "api.mainnet-beta.solana.com", paths: WHOLE_HOST },
  { host: "*.helius-rpc.com", paths: WHOLE_HOST },
];

export const DEFAULT_COMPUTER_EGRESS_POLICY: ComputerEgressPolicy = {
  allow: DEFAULT_COMPUTER_EGRESS_ALLOW,
  deny: DEFAULT_COMPUTER_EGRESS_DENY,
  buckets: DEFAULT_COMPUTER_EGRESS_BUCKETS,
};

// ---- KV 覆盖 ----

const HostPatternSchema = z
  .string()
  .regex(/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/, "host must be a lowercase hostname or *.domain");
const PathPatternSchema = z
  .string()
  .regex(/^\/[^\s?#*]*$|^\/([^\s?#*]+\/)?\*$/, "path must start with / and may only end with /*");

const AllowRuleSchema = z
  .strictObject({
    host: HostPatternSchema,
    paths: z.array(PathPatternSchema).min(1).default(["/*"]),
    methods: z
      .array(z.enum(["GET", "HEAD", "POST"]))
      .min(1)
      .default(["GET", "HEAD"]),
    bucket: z.string().min(1),
  })
  .refine(
    (rule) => !rule.methods.includes("POST") || rule.paths.every((path) => !path.endsWith("*")),
    "POST may only be allowed on exact paths",
  );

const DenyRuleSchema = z.strictObject({
  host: HostPatternSchema,
  paths: z.array(PathPatternSchema).min(1).default(["/*"]),
});

const BucketSchema = z.strictObject({
  capacity: z.number().positive().max(100_000),
  refillPerMinute: z.number().positive().max(100_000),
  unit: z.enum(["request", "hl_info_weight"]),
});

const EgressOverrideSchema = z.strictObject({
  allow: z.array(AllowRuleSchema).optional(),
  deny: z.array(DenyRuleSchema).optional(),
  buckets: z.record(z.string().min(1), BucketSchema).optional(),
});

const ComputerSectionSchema = z.looseObject({ v: z.literal(1), egress: z.unknown().optional() });

/** KV 读的结果：读失败（KV 抛错 / JSON 解析失败）与「没有这个键」分开。 */
export type ComputerConfigRead =
  { readonly ok: true; readonly value: unknown } | { readonly ok: false };

/**
 * 出网策略：代码缺省 + KV `computer.egress` 覆盖。返回 null = fail-closed（全拒）：KV 读失败、`computer` 键形状不对、`egress`
 * 形状不对、白名单引用了不存在的桶。缺键（`computer` 或 `egress` 不存在）= 全用缺省。
 */
export function computerEgressPolicyOf(read: ComputerConfigRead): ComputerEgressPolicy | null {
  if (!read.ok) return null;
  if (read.value === null || read.value === undefined) return DEFAULT_COMPUTER_EGRESS_POLICY;
  const section = ComputerSectionSchema.safeParse(read.value);
  if (!section.success) return null;
  if (section.data.egress === undefined) return DEFAULT_COMPUTER_EGRESS_POLICY;
  const override = EgressOverrideSchema.safeParse(section.data.egress);
  if (!override.success) return null;
  const buckets = { ...DEFAULT_COMPUTER_EGRESS_BUCKETS, ...override.data.buckets };
  const allow = override.data.allow ?? DEFAULT_COMPUTER_EGRESS_ALLOW;
  if (allow.some((rule) => !Object.hasOwn(buckets, rule.bucket))) return null;
  return {
    allow,
    deny: [...DEFAULT_COMPUTER_EGRESS_DENY, ...(override.data.deny ?? [])],
    buckets,
  };
}

// ---- 判定 ----

export type ComputerEgressDenyReason =
  /** 出网配置读不到 / 读不懂（fail-closed）。 */
  | "config_unavailable"
  /** 命中拒绝清单。 */
  | "denylisted"
  /** host + path 在白名单里，但方法没登记（写方法默认拒）。 */
  | "method_not_allowed"
  /** 不在白名单。 */
  | "not_allowlisted"
  /** 本所有者对该 host 的令牌桶空了。 */
  | "rate_limited";

export type ComputerEgressDecision =
  | { readonly kind: "allow"; readonly host: string; readonly bucket: string }
  | { readonly kind: "deny"; readonly host: string; readonly reason: ComputerEgressDenyReason };

export interface ComputerEgressRequest {
  readonly method: string;
  readonly url: string;
}

/** 出网判定（不含令牌桶）。只看 host / path / method，query 不参与。 */
export function decideComputerEgress(
  policy: ComputerEgressPolicy | null,
  request: ComputerEgressRequest,
): ComputerEgressDecision {
  const target = parseTarget(request.url);
  const host = target?.host ?? "";
  if (policy === null) return { kind: "deny", host, reason: "config_unavailable" };
  if (target === null) return { kind: "deny", host, reason: "not_allowlisted" };
  // 拒绝清单对原样路径与解码后的路径都判（`/%65xchange` 不能绕过 `/exchange`），模式与路径都转小写比（大小写不敏感）。
  const denyPaths = [target.rawPath, target.decodedPath].map((path) => path.toLowerCase());
  const denied = policy.deny.some(
    (rule) =>
      hostMatches(rule.host, host) &&
      rule.paths.some((pattern) =>
        denyPaths.some((path) => pathMatches(pattern.toLowerCase(), path)),
      ),
  );
  if (denied) return { kind: "deny", host, reason: "denylisted" };

  const method = request.method.toUpperCase();
  const located = policy.allow.filter(
    (rule) =>
      hostMatches(rule.host, host) &&
      rule.paths.some((pattern) => pathMatches(pattern, target.rawPath)),
  );
  if (located.length === 0) return { kind: "deny", host, reason: "not_allowlisted" };
  const rule = located.find((candidate) => candidate.methods.some((allowed) => allowed === method));
  if (rule === undefined) return { kind: "deny", host, reason: "method_not_allowed" };
  return { kind: "allow", host, bucket: rule.bucket };
}

interface EgressTarget {
  readonly host: string;
  readonly rawPath: string;
  readonly decodedPath: string;
}

function parseTarget(url: string): EgressTarget | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const rawPath = parsed.pathname === "" ? "/" : parsed.pathname;
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    // 解不开的转义：拒绝清单按原样判，白名单本来就只按原样配。
    decodedPath = rawPath;
  }
  return { host, rawPath, decodedPath };
}

function hostMatches(pattern: string, host: string): boolean {
  if (pattern.startsWith("*.")) return host.endsWith(pattern.slice(1));
  return pattern === host;
}

function pathMatches(pattern: string, path: string): boolean {
  if (pattern === "/*") return true;
  if (pattern.endsWith("/*")) {
    const prefix = pattern.slice(0, -2);
    return path === prefix || path.startsWith(`${prefix}/`);
  }
  return pattern === path;
}

// ---- 令牌桶 ----

/**
 * HL `/info` 的官方 weight（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits>）：
 * `l2Book` / `allMids` / `clearinghouseState` / `orderStatus` / `spotClearinghouseState` / `exchangeStatus` 为 2，`userRole` 为 60，
 * 其余为 20。按返回条数追加的 weight（`userFills` 等）出网前不可知，不计——预算已按 1/10 留余量。请求体读不出 `type` 按 20 计。
 */
export function hlInfoWeightOf(infoType: string | null): number {
  if (infoType !== null && HL_INFO_LIGHT_TYPES.has(infoType)) return 2;
  if (infoType === "userRole") return 60;
  return 20;
}

const HL_INFO_LIGHT_TYPES = new Set([
  "l2Book",
  "allMids",
  "clearinghouseState",
  "orderStatus",
  "spotClearinghouseState",
  "exchangeStatus",
]);

/** 一次请求要扣的令牌数。 */
export function computerEgressCostOf(
  bucket: ComputerEgressBucket,
  hlInfoType: string | null,
): number {
  return bucket.unit === "hl_info_weight" ? hlInfoWeightOf(hlInfoType) : 1;
}

export interface ComputerEgressBucketState {
  readonly tokens: number;
  readonly updatedAtMs: number;
}

export type ComputerEgressTake =
  | { readonly allowed: true; readonly state: ComputerEgressBucketState }
  | {
      readonly allowed: false;
      readonly state: ComputerEgressBucketState;
      /** 攒够本次所需令牌还要等多久（秒，向上取整，≥ 1）。 */
      readonly retryAfterSec: number;
    };

/** 令牌桶：先按流逝时间回填（不超过容量），够扣就扣。没有状态 = 满桶。 */
export function takeComputerEgressTokens(
  previous: ComputerEgressBucketState | undefined,
  bucket: ComputerEgressBucket,
  cost: number,
  nowMs: number,
): ComputerEgressTake {
  const refilled =
    previous === undefined
      ? bucket.capacity
      : Math.min(
          bucket.capacity,
          previous.tokens +
            (Math.max(0, nowMs - previous.updatedAtMs) / 60_000) * bucket.refillPerMinute,
        );
  if (refilled >= cost) {
    return { allowed: true, state: { tokens: refilled - cost, updatedAtMs: nowMs } };
  }
  const waitSec = safeBN(cost - refilled)
    .times(60)
    .div(bucket.refillPerMinute)
    .integerValue(BigNumber.ROUND_CEIL);
  return {
    allowed: false,
    state: { tokens: refilled, updatedAtMs: nowMs },
    retryAfterSec: BigNumber.max(waitSec, 1).toNumber(),
  };
}

// ---- 被拒说明 ----

/** 被拒响应的说明正文（给容器里的脚本 / 模型看）：只带 host，不回显 path / query。 */
export function computerEgressDenialMessage(
  reason: ComputerEgressDenyReason,
  host: string,
): string {
  switch (reason) {
    case "config_unavailable":
      return "Sigla computer egress is temporarily unavailable (network policy could not be loaded). Try again later.\n";
    case "denylisted":
      return `Blocked by Sigla computer egress: ${host} is on the deny list (Sigla API, blockchain RPC and venue write endpoints are never reachable from the computer). Hand trade intents back to the chat; the bot places them after user confirmation.\n`;
    case "method_not_allowed":
      return `Blocked by Sigla computer egress: this method is not allowed for ${host}. The computer may only make read-only requests.\n`;
    case "not_allowlisted":
      return `Blocked by Sigla computer egress: ${host} is not on the computer allowlist (package registries, venue read APIs and public market data only).\n`;
    case "rate_limited":
      return `Sigla computer egress rate limit reached for ${host}. Slow down and retry later.\n`;
  }
}
