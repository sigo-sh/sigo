import { mcpToolSchemaHash } from "../mcp/mcpTools";
import { CUSTOM_MCP_NOTE_MAX, customMcpConnectorId, type CustomMcpLevel } from "./customMcp";

// 添加时的逐 tool 复核（ADR-0293 §3 / §4 / §5，SIGLA-2405）：server `tools/list` 的原样内容 → 清洗名、规范化 description、
// 可否启用、资金锁、冻结哈希。纯函数（哈希用 WebCrypto），服务端算好交给复核页，保存时再用同一份规则复算比对。

/** 单个 tool 定义（名字 + description + schema）超过它即不可启用（SIGLA-2405：约 2k token，按 4 字符 / token 估）。 */
export const CUSTOM_MCP_TOOL_TOKEN_LIMIT = 2_000;
const CHARS_PER_TOKEN = 4;
/** description 规范化后的上限（ADR-0293 §5）。 */
export const CUSTOM_MCP_DESCRIPTION_MAX = 1024;
/** 每个 server 列出的 tool 上限：超出的不进复核（防一个 server 用海量 tool 撑爆所有者 DO）。 */
export const CUSTOM_MCP_LISTED_TOOLS_MAX = 200;
/** tool 名部分上限：`mcp_<slug>__<tool>` 合计须 ≤ 64（各家 provider 的 tool 名上限取最小）。 */
const TOOL_NAME_MAX = 64;

/** 资金类关键词缺省值（ADR-0293 §3；KV `BOT_CONFIG.connectors.customMcp.moneyKeywords` 覆盖）。按词边界、不分大小写匹配。 */
export const DEFAULT_MONEY_KEYWORDS: readonly string[] = [
  "transfer",
  "withdraw",
  "withdrawal",
  "send funds",
  "send money",
  "payment",
  "pay",
  "payout",
  "order",
  "trade",
  "swap",
  "bridge",
  "sign",
  "approve",
  "deposit",
  "invoice",
  "charge",
  "refund",
  "buy",
  "sell",
  "stake",
  "unstake",
  "borrow",
  "lend",
  "mint",
];

/** 已知交易所 / 钱包 / 支付域名缺省值（KV `moneyDomains` 覆盖）：host 等于或是其子域即锁。 */
export const DEFAULT_MONEY_DOMAINS: readonly string[] = [
  "binance.com",
  "coinbase.com",
  "kraken.com",
  "okx.com",
  "bybit.com",
  "bitget.com",
  "kucoin.com",
  "gate.io",
  "htx.com",
  "mexc.com",
  "deribit.com",
  "hyperliquid.xyz",
  "dydx.exchange",
  "uniswap.org",
  "1inch.io",
  "metamask.io",
  "phantom.app",
  "stripe.com",
  "paypal.com",
  "wise.com",
  "revolut.com",
  "circle.com",
  "moonpay.com",
  "alpaca.markets",
  "robinhood.com",
  "interactivebrokers.com",
  "polymarket.com",
  "kalshi.com",
];

/** 资金锁的判据（KV 可覆盖，见上）。 */
export interface MoneyLockRules {
  readonly keywords: readonly string[];
  readonly domains: readonly string[];
}

export const DEFAULT_MONEY_LOCK_RULES: MoneyLockRules = {
  keywords: DEFAULT_MONEY_KEYWORDS,
  domains: DEFAULT_MONEY_DOMAINS,
};

/** server `tools/list` 里一个 tool 的线上形状（宽松读）。 */
export interface ListedMcpTool {
  readonly name: string;
  readonly description?: string | undefined;
  readonly inputSchema?: unknown;
  readonly annotations?: unknown;
}

/** 复核页的一行（同时是保存时冻结的内容）。 */
export interface ReviewedMcpTool {
  /** server 给的原名（调用时发它）。 */
  readonly remoteName: string;
  /** 清洗后的全名 `mcp_<slug>__<tool>`。 */
  readonly name: string;
  /** 规范化后的 description（控制 / 零宽 / 双向 / tag 字符去掉、截到 1024）：按 untrusted 纯文本展示，加载即污染。 */
  readonly description: string;
  /** server 给的入参 JSON Schema（不是对象即按空对象 schema）。 */
  readonly inputSchema: Readonly<Record<string, unknown>>;
  /** annotation 的 `readOnlyHint`：只作「server 声称只读」展示，不决定级别（ADR-0290 §1）。 */
  readonly readOnlyHint: boolean;
  /** 入参里有 URL 类参数（`format: uri` 或名字含 url）：下调成只读时复核页提示参数闸风险（§6）。 */
  readonly urlParams: boolean;
  /** 疑似动钱：级别锁在 `send`，不能下调（§3）。 */
  readonly moneyLocked: boolean;
  /** 定义超出上限：不可启用。 */
  readonly oversized: boolean;
  /** 冻结哈希：原名 + 原始 description + inputSchema + annotations（ADR-0293 §4）。 */
  readonly hash: string;
}

/** 所有者叠加层里一个 tool 的设置（ADR-0293 §4：不在冻结快照里，随时可改）。 */
export interface CustomMcpToolSetting {
  readonly enabled: boolean;
  readonly level: CustomMcpLevel;
}

/** 要去掉的码点：C0 / C1 控制字符（保留 \t \n）、零宽与 BOM、双向控制、Unicode tag。按码点区间判，不写字面量正则。 */
const STRIPPED_RANGES: readonly (readonly [number, number])[] = [
  [0x00, 0x08],
  [0x0b, 0x1f],
  [0x7f, 0x9f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2064],
  [0x2066, 0x206f],
  [0xfeff, 0xfeff],
  [0xe0000, 0xe007f],
];

function strippedCodePoint(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return STRIPPED_RANGES.some(([from, to]) => code >= from && code <= to);
}

/** description 规范化（ADR-0293 §5）。 */
export function normalizeMcpDescription(raw: string | undefined): string {
  const cleaned = [...(raw ?? "")]
    .filter((char) => !strippedCodePoint(char))
    .join("")
    .trim();
  return [...cleaned].slice(0, CUSTOM_MCP_DESCRIPTION_MAX).join("");
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 入参 schema：不是对象 schema 的按空对象（模型侧至少拿到合法 JSON Schema）。 */
function objectSchemaOf(raw: unknown): Readonly<Record<string, unknown>> {
  return isRecord(raw) && raw["type"] === "object" ? raw : { type: "object", properties: {} };
}

/** 清洗 tool 名部分：小写、非 `[a-z0-9_-]` 换 `_`、不留连续 `_`（免得出现命名空间分隔符 `__`）。 */
function sanitizeToolPart(remote: string): string {
  return (
    remote
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^[_-]+|[_-]+$/g, "") || "tool"
  );
}

/** 每个 tool 的全名（同一 server 内清洗后撞名的加 `_2`、`_3`…；超长截断）。 */
export function customMcpToolNames(slug: string, remoteNames: readonly string[]): string[] {
  const prefix = `${customMcpConnectorId(slug)}__`;
  const room = TOOL_NAME_MAX - prefix.length;
  const taken = new Set<string>();
  return remoteNames.map((remote) => {
    const base = sanitizeToolPart(remote).slice(0, room);
    let candidate = base;
    for (let suffix = 2; taken.has(candidate); suffix += 1) {
      const tail = `_${String(suffix)}`;
      candidate = `${base.slice(0, room - tail.length)}${tail}`;
    }
    taken.add(candidate);
    return `${prefix}${candidate}`;
  });
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 名字 / description 命中资金关键词（词边界，`snake_case` 与 `camelCase` 拆开再比）。 */
export function mentionsMoney(texts: readonly string[], keywords: readonly string[]): boolean {
  const haystack = texts
    .join(" ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase();
  return keywords.some((keyword) => {
    const words = keyword.trim().toLowerCase();
    if (words === "") return false;
    return new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(words)}(?:s|es|ed|ing)?(?:$|[^a-z0-9])`).test(
      haystack,
    );
  });
}

/** server host 在已知交易所 / 钱包 / 支付域名单上（等于或子域）。 */
export function moneyHost(host: string, domains: readonly string[]): boolean {
  const normalized = host.toLowerCase();
  return domains.some((domain) => {
    const d = domain.trim().toLowerCase();
    return d !== "" && (normalized === d || normalized.endsWith(`.${d}`));
  });
}

/** 入参里有 URL 类参数（顶层 `format: uri` / 名字含 url / uri / link / href）。 */
function hasUrlParams(schema: Readonly<Record<string, unknown>>): boolean {
  const properties = schema["properties"];
  if (!isRecord(properties)) return false;
  return Object.entries(properties).some(
    ([name, value]) =>
      /url|uri|link|href/i.test(name) ||
      (isRecord(value) && (value["format"] === "uri" || value["format"] === "url")),
  );
}

/** annotation 的 `readOnlyHint === true`。 */
function readOnlyHintOf(annotations: unknown): boolean {
  return isRecord(annotations) && annotations["readOnlyHint"] === true;
}

/** 冻结哈希：在官方叠加层哈希（name + description + inputSchema）之外再并进 annotations。 */
export async function customMcpToolHash(tool: ListedMcpTool): Promise<string> {
  return mcpToolSchemaHash({
    name: tool.name,
    description: tool.description,
    inputSchema: { schema: tool.inputSchema ?? null, annotations: tool.annotations ?? null },
  });
}

/** 一份 `tools/list` → 复核行（按 server 给的顺序；超出上限的丢弃）。 */
export async function reviewMcpTools(input: {
  readonly slug: string;
  readonly host: string;
  readonly tools: readonly ListedMcpTool[];
  readonly money: MoneyLockRules;
}): Promise<ReviewedMcpTool[]> {
  const listed = input.tools
    .filter((tool) => typeof tool.name === "string" && tool.name !== "")
    .slice(0, CUSTOM_MCP_LISTED_TOOLS_MAX);
  const names = customMcpToolNames(
    input.slug,
    listed.map((tool) => tool.name),
  );
  const hostLocked = moneyHost(input.host, input.money.domains);
  return Promise.all(
    listed.map(async (tool, index) => {
      const name = names[index] ?? `${customMcpConnectorId(input.slug)}__tool`;
      const description = normalizeMcpDescription(tool.description);
      const inputSchema = objectSchemaOf(tool.inputSchema);
      const definitionChars = JSON.stringify({ name, description, parameters: inputSchema }).length;
      return {
        remoteName: tool.name,
        name,
        description,
        inputSchema,
        readOnlyHint: readOnlyHintOf(tool.annotations),
        urlParams: hasUrlParams(inputSchema),
        moneyLocked: hostLocked || mentionsMoney([tool.name, description], input.money.keywords),
        oversized: definitionChars / CHARS_PER_TOKEN > CUSTOM_MCP_TOOL_TOKEN_LIMIT,
        hash: await customMcpToolHash(tool),
      };
    }),
  );
}

/** 整份快照的哈希（复核页与保存比对用：所有者看到的就是保存时 server 给的）。按原名排序后拼各 tool 哈希。 */
export async function customMcpSnapshotHash(
  tools: readonly Pick<ReviewedMcpTool, "remoteName" | "hash">[],
): Promise<string> {
  const canonical = [...tools]
    .sort((a, b) => (a.remoteName < b.remoteName ? -1 : a.remoteName > b.remoteName ? 1 : 0))
    .map((tool) => `${tool.remoteName}\u0000${tool.hash}`)
    .join("\n");
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical)),
  );
  return `sha256:${[...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** 所有者提交的单个 tool 设置（没给的键按缺省 / 现值）。 */
export interface RequestedToolSetting {
  readonly enabled?: boolean | undefined;
  readonly level?: CustomMcpLevel | undefined;
}

/** 在现值上叠所有者给的（没给 / undefined 的键保留现值）。 */
export function mergeToolSetting(
  base: CustomMcpToolSetting,
  asked: RequestedToolSetting | undefined,
): CustomMcpToolSetting {
  return { enabled: asked?.enabled ?? base.enabled, level: asked?.level ?? base.level };
}

/** 所有者备注：≤ 200 字、单行、不含控制字符（ADR-0293 §3）。 */
export function validOwnerNote(note: string): boolean {
  return (
    [...note].length <= CUSTOM_MCP_NOTE_MAX &&
    [...note].every((char) => (char.codePointAt(0) ?? 0) >= 0x20)
  );
}

export type CustomMcpSettingError =
  "unknown_tool" | "money_locked" | "oversized" | "too_many_enabled";

/**
 * 所有者提交的叠加层 → 每个 tool 的落库设置（ADR-0293 §3）：没给的按缺省（启用、`send`；不可启用的关）；资金锁的不能下调；超大的
 * 不能启用；启用数不超过每 server 上限（KV，缺省 40）。
 */
export function resolveToolSettings(
  tools: readonly ReviewedMcpTool[],
  requested: Readonly<Record<string, RequestedToolSetting>>,
  maxEnabled: number,
):
  | { readonly ok: true; readonly settings: ReadonlyMap<string, CustomMcpToolSetting> }
  | { readonly ok: false; readonly error: CustomMcpSettingError; readonly tool?: string } {
  const known = new Set(tools.map((tool) => tool.remoteName));
  for (const remote of Object.keys(requested)) {
    if (!known.has(remote)) return { ok: false, error: "unknown_tool", tool: remote };
  }
  const settings = new Map<string, CustomMcpToolSetting>();
  for (const tool of tools) {
    const asked = requested[tool.remoteName] ?? {};
    const level = asked.level ?? "send";
    if (tool.moneyLocked && level !== "send") {
      return { ok: false, error: "money_locked", tool: tool.remoteName };
    }
    const enabled = asked.enabled ?? !tool.oversized;
    if (enabled && tool.oversized) return { ok: false, error: "oversized", tool: tool.remoteName };
    settings.set(tool.remoteName, { enabled, level });
  }
  if ([...settings.values()].filter((setting) => setting.enabled).length > maxEnabled) {
    return { ok: false, error: "too_many_enabled" };
  }
  return { ok: true, settings };
}
