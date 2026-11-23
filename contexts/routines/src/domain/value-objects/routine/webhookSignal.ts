import { z } from "zod";

import { safeBNNullable } from "@sigla/shared-kernel/server";

// 来件解析（SIGLA-2440，ADR-0305 §4）：一封来件 = 信号字段 + 附加数值（结构化，不污染 Run）+ 其余内容（untrusted，非空才污染）。
// 平台固定的封闭字段集，只认 JSON 顶层键，不开用户自定义 schema。校验失败不拒收：那一项降为其余内容、照跑，并留一条降级说明
//（TradingView 看不到响应体，4xx 等于信号静默丢失）。纯函数、零 IO，两壳与 apps/bot 共用。

/** 来件信号字段：只含枚举、十进制与白名单短标识，承载不了指令。缺省的字段不出现。 */
export const WebhookSignalSchema = z.strictObject({
  /** 去重键（短标识 ≤ 64）。 */
  id: z.string().optional(),
  /** 规范化成 ISO 8601（UTC）。 */
  time: z.string().optional(),
  /** 原样交给模型，不在这里映射成 HL coin（ADR-0305 §6 只校验不映射）。 */
  ticker: z.string().optional(),
  action: z.enum(["buy", "sell", "close"]).optional(),
  /** 规范十进制字符串，> 0。 */
  price: z.string().optional(),
  /** 规范十进制字符串，> 0，无单位（闸不读，只是给模型的提示）。 */
  size: z.string().optional(),
  interval: z.string().optional(),
});
export type WebhookSignal = z.infer<typeof WebhookSignalSchema>;
export type WebhookSignalField = keyof WebhookSignal;

/** 信号字段的展示顺序（ADR-0305 §4 表序）。 */
const SIGNAL_FIELD_ORDER: readonly WebhookSignalField[] = [
  "ticker",
  "action",
  "price",
  "size",
  "interval",
  "time",
  "id",
];

/** 信号字段的展示行：按表序、只含出现了的字段。两壳的来件卡与投递记录共用，壳只管格式化。 */
export function webhookSignalEntries(
  signal: WebhookSignal,
): readonly (readonly [WebhookSignalField, string])[] {
  return SIGNAL_FIELD_ORDER.flatMap((field) => {
    const value = signal[field];
    return value === undefined ? [] : [[field, value] as const];
  });
}

/** 附加数值：键 → 有限数字或布尔（TradingView `{{plot_0}}` / `rsi` 这类指标值）。 */
export const WebhookExtrasSchema = z.record(z.string(), z.union([z.number(), z.boolean()]));
export type WebhookExtras = z.infer<typeof WebhookExtrasSchema>;

/** 降级 / 处理说明：来件卡与来件记录据此告诉用户回去修模板。 */
export const WebhookParseNoteSchema = z.discriminatedUnion("kind", [
  /** 字段名是信号字段（或别名），但值不合法：那一项已按原文进其余内容。 */
  z.strictObject({ kind: z.literal("invalid_field"), field: z.string().max(32) }),
  /** 整体不是 JSON 对象（非 JSON 原文 / 顶层是数组或标量）：整段按原文处理。 */
  z.strictObject({ kind: z.literal("not_json_object") }),
  /** 附加数值超过上限：超出的已按原文进其余内容。 */
  z.strictObject({ kind: z.literal("extras_overflow"), dropped: z.number().int().min(1) }),
  /** 名叫 secret / token / password 的顶层键：已脱敏，不进模型、不进来件记录。 */
  z.strictObject({ kind: z.literal("redacted"), field: z.string().max(32) }),
]);
export type WebhookParseNote = z.infer<typeof WebhookParseNoteSchema>;

export interface ParsedWebhookDelivery {
  readonly signal: WebhookSignal;
  readonly extras: WebhookExtras;
  /** 其余内容的原文（未包装）；空串 = 没有其余内容 ⇒ 不污染。 */
  readonly rest: string;
  readonly notes: readonly WebhookParseNote[];
}

/** 附加数值至多 16 个（ADR-0305 §4）。 */
export const WEBHOOK_MAX_EXTRAS = 16;

const SHORT_ID = /^[A-Za-z0-9:._/-]{1,64}$/;
const TICKER = /^[A-Za-z0-9:._/-]{1,32}$/;
const INTERVAL = /^[A-Za-z0-9]{1,16}$/;
const EXTRA_KEY = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
/** 字符串形态的十进制：无符号、无指数、无十六进制（`BigNumber("0x10")` 能解析，这里先挡）。 */
const PLAIN_DECIMAL = /^\d+(\.\d+)?$/;
const EPOCH_DIGITS = /^\d{9,13}$/;
/** 秒 / 毫秒分界：< 1e11 按秒（到 5138 年），否则按毫秒。 */
const EPOCH_MS_THRESHOLD = 1e11;

/** 在来件记录里脱敏、不进模型的顶层键（大小写不敏感）。 */
const SENSITIVE_KEYS: ReadonlySet<string> = new Set(["secret", "token", "password"]);
const REDACTED = "[redacted]";

/** 信号字段 ← 可接受的键（小写；匹配不分大小写。规范名在前；同一字段先到先得，后到的键——含只差大小写的——按普通键处理）。 */
const FIELD_KEYS: Readonly<Record<WebhookSignalField, readonly string[]>> = {
  id: ["id"],
  time: ["time", "timenow"],
  ticker: ["ticker", "symbol"],
  action: ["action", "side"],
  price: ["price"],
  size: ["size", "qty", "quantity", "contracts"],
  interval: ["interval"],
};

const FIELD_OF_KEY: ReadonlyMap<string, WebhookSignalField> = new Map(
  (Object.entries(FIELD_KEYS) as [WebhookSignalField, readonly string[]][]).flatMap(
    ([field, keys]) => keys.map((key) => [key, field] as const),
  ),
);

const ACTION_ALIASES: Readonly<Record<string, NonNullable<WebhookSignal["action"]>>> = {
  buy: "buy",
  long: "buy",
  sell: "sell",
  short: "sell",
  close: "close",
  flat: "close",
  exit: "close",
};

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(key.toLowerCase());
}

function shortId(value: unknown, pattern: RegExp): string | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return pattern.test(String(value)) ? String(value) : null;
  }
  return typeof value === "string" && pattern.test(value) ? value : null;
}

function positiveDecimal(value: unknown): string | null {
  let parsed = null;
  if (typeof value === "number" && Number.isFinite(value)) parsed = safeBNNullable(value);
  else if (typeof value === "string" && PLAIN_DECIMAL.test(value.trim())) {
    parsed = safeBNNullable(value.trim());
  }
  return parsed !== null && parsed.isFinite() && parsed.gt(0) ? parsed.toFixed() : null;
}

function signalTime(value: unknown): string | null {
  let ms: number | null = null;
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) ms = value;
  else if (typeof value === "string" && EPOCH_DIGITS.test(value)) ms = Number.parseInt(value, 10);
  else if (typeof value === "string" && z.iso.datetime({ offset: true }).safeParse(value).success) {
    ms = Date.parse(value);
  }
  if (ms === null || Number.isNaN(ms)) return null;
  const at = new Date(ms < EPOCH_MS_THRESHOLD ? ms * 1000 : ms);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

function signalValue(field: WebhookSignalField, value: unknown): string | null {
  switch (field) {
    case "id":
      return shortId(value, SHORT_ID);
    case "time":
      return signalTime(value);
    case "ticker":
      return shortId(value, TICKER);
    case "action":
      return typeof value === "string"
        ? (ACTION_ALIASES[value.trim().toLowerCase()] ?? null)
        : null;
    case "price":
    case "size":
      return positiveDecimal(value);
    case "interval":
      return shortId(value, INTERVAL);
  }
}

function isExtraValue(value: unknown): value is number | boolean {
  return typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value));
}

function parseJsonObject(body: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * 拆一封来件（ADR-0305 §4）。不看 Content-Type，一律先试 JSON：
 * - 空 body（含纯空白）合法：没有信号、没有其余内容、不污染；
 * - 不是 JSON 对象：整段按原文进其余内容，记 `not_json_object`；
 * - JSON 对象：顶层键依次判信号字段（含别名）→ 敏感键（脱敏丢弃）→ 附加数值（≤ 16）→ 其余内容。信号字段名下的坏值不当附加数值，
 *   直接进其余内容并记 `invalid_field`。其余内容 = 剩下的键按原值重新序列化成一个 JSON 对象。
 */
export function parseWebhookDelivery(body: string): ParsedWebhookDelivery {
  if (body.trim() === "") return { signal: {}, extras: {}, rest: "", notes: [] };
  const object = parseJsonObject(body);
  if (object === null) {
    return { signal: {}, extras: {}, rest: body, notes: [{ kind: "not_json_object" }] };
  }
  const signal: Record<string, string> = {};
  const extras: Record<string, number | boolean> = {};
  const rest: Record<string, unknown> = {};
  const notes: WebhookParseNote[] = [];
  let dropped = 0;
  for (const [key, value] of Object.entries(object)) {
    const field = FIELD_OF_KEY.get(key.toLowerCase());
    if (field !== undefined && !(field in signal)) {
      const parsed = signalValue(field, value);
      if (parsed !== null) signal[field] = parsed;
      else {
        rest[key] = value;
        notes.push({ kind: "invalid_field", field: key });
      }
    } else if (isSensitiveKey(key)) {
      notes.push({ kind: "redacted", field: key.slice(0, 32) });
    } else if (EXTRA_KEY.test(key) && isExtraValue(value)) {
      if (Object.keys(extras).length < WEBHOOK_MAX_EXTRAS) extras[key] = value;
      else {
        rest[key] = value;
        dropped += 1;
      }
    } else {
      rest[key] = value;
    }
  }
  if (dropped > 0) notes.push({ kind: "extras_overflow", dropped });
  return {
    signal: WebhookSignalSchema.parse(signal),
    extras,
    rest: Object.keys(rest).length === 0 ? "" : JSON.stringify(rest),
    notes,
  };
}

/**
 * 来件记录落库前脱敏（ADR-0305 §4 末条）：JSON 对象顶层名叫 secret / token / password 的键（大小写不敏感）值换成 `[redacted]`。
 * 没有敏感键（或不是 JSON 对象）原样返回，保留原始字节形状；有就按解析后的对象重新序列化。
 */
export function redactWebhookBody(body: string): string {
  const object = parseJsonObject(body);
  if (object === null || !Object.keys(object).some(isSensitiveKey)) return body;
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(object).map(([key, value]) => [key, isSensitiveKey(key) ? REDACTED : value]),
    ),
  );
}

/**
 * 设置页「复制 TradingView 消息模板」（ADR-0305 §3 / §7）：只含信号字段 `id` / `time` / `ticker` / `action` / `price`，不含 `size`
 *（无单位，下多少由 task 说）、不含令牌。`id` 用 ticker + 触发时刻拼，TradingView 重发与同一分钟的重复触发都按它去重。`price` 不加引号
 *（TradingView 替换后是数字）。`{{strategy.order.action}}` 只在策略 alert 里有值；指标 alert 让用户改成固定的 buy / sell。
 */
export const TRADINGVIEW_MESSAGE_TEMPLATE = `{
  "id": "{{ticker}}-{{timenow}}",
  "time": "{{timenow}}",
  "ticker": "{{ticker}}",
  "action": "{{strategy.order.action}}",
  "price": {{close}}
}`;
