/**
 * `/api/builder/v1/sign` 的**签名白名单**（SIGLA-1398 包 C）。
 *
 * 客户端 SDK `@polymarket/client`（`remoteBuilderSigning`）对 CLOB / relayer 的每个 REST 调用都先回调本
 * 端点取 `POLY_BUILDER_*` 四个头，所以真正会被要求签名的 `{method, path}` 是一个**有限集合**——下面
 * 逐条从 SDK `dist` 里 `clob` / `secureClob` / `relayer` 的调用点枚举而来（升 SDK 时对照 `dist` 重列）。
 * 凭据下发是 SDK 设计（zod 强制四个头非空），本策略要堵的是「任何会话都能拿它签**任意** path」。
 *
 * 🔴 刻意**不在名单里**：`/auth/builder-api-key`（建 / 删 / 查 builder 密钥）与 `DELETE /auth/api-key`。
 * Sigla 从不调它们；一旦被签出去，等于替攻击者操作我们的 builder 账户。
 *
 * path 逐字匹配 SDK 传给 signer 的字符串——包含 `books` 这类**不带前导斜杠**的批量端点；
 * query 参数不参与签名（SDK 的 `params` 与 `path` 分开）。
 *
 * body 校验只管**结构与必填字段**（防「拿签名机签任意负载」），不复刻 Polymarket 的业务校验。
 */

export interface BuilderSignRequestLike {
  readonly method: string;
  readonly path: string;
  readonly body?: string;
}

export type BuilderSignVerdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: 400 | 403; readonly reason: string };

type BodyRule =
  "none" | "object" | "object-array" | "string-array" | { readonly required: string[] };

interface PolicyEntry {
  readonly method: "GET" | "POST" | "DELETE";
  /** 逐字匹配的 path，或带单段动态 id 的正则（id 只许 `[A-Za-z0-9_.:-]`）。 */
  readonly path: string | RegExp;
  readonly body: BodyRule;
}

const ID = "[A-Za-z0-9_.:-]+";
const dynamic = (prefix: string): RegExp => new RegExp(`^${prefix}${ID}$`);

const get = (path: string | RegExp): PolicyEntry => ({ method: "GET", path, body: "none" });

const POLICY: readonly PolicyEntry[] = [
  // ── CLOB 公开读（SDK 的 `clob` client 对每个请求都会先问 signer）──
  ...[
    "/auth/derive-api-key",
    "/book",
    "/builder/trades",
    "/last-trade-price",
    "/midpoint",
    "/neg-risk",
    "/price",
    "/prices-history",
    "/rewards/markets/current",
    "/spread",
    "/tick-size",
  ].map(get),
  get(dynamic("/clob-markets/")),
  get(dynamic("/fees/builder-fees/")),
  get(dynamic("/markets-by-token/")),
  get(dynamic("rewards/markets/")),
  // 批量读：body 是对象数组（`token_id` 等），SDK 传的 path 不带前导斜杠。
  ...["books", "last-trades-prices", "midpoints", "prices", "spreads"].map((path): PolicyEntry => ({
    method: "POST",
    path,
    body: "object-array",
  })),
  // L1 派生 / 创建用户 API key（无 body，凭据在 L1 头里）。
  { method: "POST", path: "/auth/api-key", body: "none" },
  // ── CLOB 已认证（secureClob）──
  ...[
    "/auth/api-keys",
    "/auth/ban-status/closed-only",
    "/balance-allowance",
    "/balance-allowance/update",
    "/data/orders",
    "/data/trades",
    "/notifications",
    "/order-scoring",
    "/rewards/user",
    "/rewards/user/markets",
    "/rewards/user/percentages",
    "/rewards/user/total",
  ].map(get),
  get(dynamic("/data/order/")),
  // 下单：builder 归因就是为这两条签的。
  { method: "POST", path: "/order", body: { required: ["order"] } },
  { method: "POST", path: "/orders", body: "object-array" },
  { method: "POST", path: "/orders-scoring", body: "string-array" },
  // 撤单。
  { method: "DELETE", path: "/order", body: { required: ["orderID"] } },
  { method: "DELETE", path: "/orders", body: "string-array" },
  { method: "DELETE", path: "/cancel-all", body: "none" },
  { method: "DELETE", path: "/cancel-market-orders", body: "object" },
  { method: "DELETE", path: "/notifications", body: "none" },
  // ── relayer（gasless 部署 / 授权 / 提交）──
  get("/deployed"),
  get("/v1/account/transactions/params"),
  get(dynamic("/v1/account/transactions/")),
  { method: "POST", path: "/submit", body: { required: ["type", "from"] } },
];

function matchesPath(entry: PolicyEntry, path: string): boolean {
  return typeof entry.path === "string" ? entry.path === path : entry.path.test(path);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

function bodyIssue(rule: BodyRule, body: string | undefined): string | null {
  if (rule === "none") return body === undefined || body === "" ? null : "body not allowed";
  if (body === undefined || body === "") return "body required";
  const parsed = parseJson(body);
  if (rule === "object") return isRecord(parsed) ? null : "body must be a JSON object";
  if (rule === "object-array") {
    return Array.isArray(parsed) && parsed.length > 0 && parsed.every(isRecord)
      ? null
      : "body must be a non-empty array of objects";
  }
  if (rule === "string-array") {
    return Array.isArray(parsed) && parsed.length > 0 && parsed.every((v) => typeof v === "string")
      ? null
      : "body must be a non-empty array of strings";
  }
  if (!isRecord(parsed)) return "body must be a JSON object";
  const missing = rule.required.find((key) => parsed[key] === undefined || parsed[key] === null);
  return missing === undefined ? null : `body is missing required field: ${missing}`;
}

/** 判定一个签名请求是否在白名单内、body 结构是否合规。不在名单 → 403；在名单但 body 不合规 → 400。 */
export function checkBuilderSignRequest(request: BuilderSignRequestLike): BuilderSignVerdict {
  const method = request.method.toUpperCase();
  const candidates = POLICY.filter((entry) => matchesPath(entry, request.path));
  const entry = candidates.find((candidate) => candidate.method === method);
  if (entry === undefined) {
    return { ok: false, status: 403, reason: "request is not allowed to be signed" };
  }
  const issue = bodyIssue(entry.body, request.body);
  return issue === null ? { ok: true } : { ok: false, status: 400, reason: issue };
}
