/**
 * cryptoPriceFrame — Polymarket **RTDS 行情频道** WS 帧的防腐解码（ADR-0065 Addendum 9；findings/01 §B2）。
 *
 * 把一条入站消息归一化为 `CryptoPriceFrame`——**纯提取、零算术**（e18 定点 → 价格的折算归 domain
 * `projectUnderlyingPricePoint`，守金融算术铁律 + 分层纪律，形态照 `marketFrame` × `observedProbability`）。
 * 判官 = docs.polymarket.com，但**本频道的形状全部以实测为准**（本域文档≠实现已第 5 例）。
 *
 * 只有两种帧要读：
 * - **回填**（`type: "subscribe"`）：订阅首帧自带 ~59 点 / ~59 秒历史 —— **「打开就有图」的唯一来源**。
 * - **增量**（`type: "update"`）：~1 帧/秒的实时价。
 *
 * 🔴 **两处会让回填静默失效的形状陷阱**（ADR-0065 A-9.4，均由本文件的测试锁住）：
 *
 * 1. **回填帧的 `topic` 是 `crypto_prices`，不是订阅时用的 `crypto_prices_chainlink`。**
 *    ⇒ 本解码器**只认 `type` + payload 形状，一律不看 `topic`**。按 topic 过滤会把整个回填丢掉，
 *    失败模式是「图要干等 60 秒才长出来」——不报错、不崩、测不出来。
 * 2. **回填点没有 `full_accuracy_value`，只有有损浮点 `value`。** 全精度定点串只在增量帧上有
 *    ⇒ 种子点低精度、实时点全精度，是**已知的精度分层**，不是漏解。
 */

/** 一个未折算的原始采样点——**字段皆原样字符串/数字，无算术**（折算见 domain 层）。 */
export interface RawUnderlyingPricePoint {
  /** unix **毫秒**时间戳（实测 13 位）。 */
  readonly timestampMs: number;
  /**
   * e18 定点整数字符串（`"65519049110000000000000"`）——**全精度真相源**。
   * 🔴 **仅增量帧有**；回填点恒 `null`（见文件头陷阱 2）。
   */
  readonly fullAccuracyValue: string | null;
  /**
   * 有损浮点 `value` 的**原样字符串化**（不做算术，只搬运）。
   * 回填点的唯一来源；增量帧上它与 `fullAccuracyValue` 并存但**不该被优先取**（D10）。
   */
  readonly value: string | null;
}

export type CryptoPriceFrameKind = "backfill" | "update";

export interface CryptoPriceFrame {
  readonly kind: CryptoPriceFrameKind;
  /** RTDS symbol（`btc/usd` 形态）——帧自证归属，故一条 socket 上的帧可按它路由。 */
  readonly symbol: string;
  /** 回填 = ~59 点；增量 = 恰 1 点。 */
  readonly points: readonly RawUnderlyingPricePoint[];
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null;
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** 浮点 `value` → 原样字符串（`null`/非有限 → null）。**只搬运不算术**。 */
function asValueString(value: unknown): string | null {
  const n = asFiniteNumber(value);
  return n === null ? null : String(n);
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** 回填帧的一个点：`{timestamp, value}`（无 `full_accuracy_value`）。 */
function decodeBackfillPoint(raw: unknown): RawUnderlyingPricePoint[] {
  if (!isObject(raw)) return [];
  const timestampMs = asFiniteNumber(raw["timestamp"]);
  const value = asValueString(raw["value"]);
  if (timestampMs === null || value === null) return [];
  return [{ timestampMs, fullAccuracyValue: null, value }];
}

/**
 * 入站消息（**已 JSON.parse 的值**）→ 一帧；非本频道 / malformed → `null`。
 *
 * ⚠️ 调用方须先挡掉空帧与非 JSON——连接建立后服务端会先发一个**零长度帧**（实测），
 * 直接 `JSON.parse("")` 会抛。`CryptoPriceTransport.handleMessage` 已负责这一层。
 */
export function decodeCryptoPriceMessage(payload: unknown): CryptoPriceFrame | null {
  if (!isObject(payload)) return null;
  const body = payload["payload"];
  if (!isObject(body)) return null;
  const symbol = asNonEmptyString(body["symbol"]);
  if (symbol === null) return null;

  // 回填：payload.data 是点数组。判据是**形状**不是 topic（见文件头陷阱 1）。
  const data = body["data"];
  if (Array.isArray(data)) {
    const points = data.flatMap(decodeBackfillPoint);
    // 空数组仍是一帧合法回填（该 symbol 暂无历史）——交给上层当「无种子」处理，不当解码失败。
    return { kind: "backfill", symbol, points };
  }

  // 增量：单点，带全精度定点串。
  const timestampMs = asFiniteNumber(body["timestamp"]);
  if (timestampMs === null) return null;
  const fullAccuracyValue = asNonEmptyString(body["full_accuracy_value"]);
  const value = asValueString(body["value"]);
  if (fullAccuracyValue === null && value === null) return null;
  return { kind: "update", symbol, points: [{ timestampMs, fullAccuracyValue, value }] };
}
