import { z } from "zod";

import { taintRef, type TaintSource } from "./taintSource";
import {
  declaredTrustOf,
  defOf,
  innerOf,
  SYMBOL_FALLBACK_MAX_CHARS,
  symbolPatternOf,
  symbolText,
  UNTRUSTED_TEXT_DEFAULT_MAX_CHARS,
} from "./textTrust";
import type { ToolNetwork } from "./toolFacts";
import { wrapUntrustedContent } from "./untrustedContent";

// connector 读 tool 的统一外壳构建器（ADR-0219 §3 + ADR-0220 §3，ADR-0288 §11 泛化，ADR-0292 §2）：每次输出都由这里盖上 `{ asOf,
// connector, connection?, network, truncated?, cards }`，按出参 schema 的字段级信任声明（(a) 结构化 / (b) 短标识 / (c) 自由文本，漏声明
// 按 (c)）清洗 / 包装，并算出本次结果的污染来源：只有真有非空 (c) 字段（含 (b) 降级）才污染。tool 的用例代码只交 body。
// untrusted 标记与网页类 tool 同一套（`untrustedContent.ts`），模型只认一种包装。

export const TOOL_NETWORKS = ["mainnet", "testnet"] as const satisfies readonly ToolNetwork[];

/** 超限列表显式标注（不静默截断）。 */
export const TruncatedSchema = z.strictObject({
  shown: z.int().min(0),
  total: z.int().min(0),
});
export type Truncated = z.infer<typeof TruncatedSchema>;

/** 出参 zod 的外壳字段：tool 契约把它展开进自己的 `strictObject`。 */
export function connectorEnvelopeShape<V extends string, C extends z.ZodType>(
  connector: V,
  card: C,
) {
  return {
    asOf: z.iso.datetime(),
    connector: z.literal(connector),
    /**
     * 所有者起的连接别名（ADR-0288 §5 / §11）：该 connector 有多个连接时才带。预留——别名形状归 SIGLA-2366，按 (b) 级声明，
     * 不过白名单即降级包裹。
     */
    connection: symbolText().optional(),
    network: z.enum(TOOL_NETWORKS),
    truncated: TruncatedSchema.optional(),
    cards: z.array(card),
  } as const;
}

/**
 * 外部服务 connector（`kind: service`）的外壳：没有 venue 网络这一维，也不出卡（v1 只读 tool 没有卡），其余同
 * {@link connectorEnvelopeShape}。
 */
export function serviceEnvelopeShape<V extends string>(connector: V) {
  const { network: _network, ...shape } = connectorEnvelopeShape(connector, z.never());
  return shape;
}

export interface ConnectorEnvelope {
  readonly asOf: string;
  readonly connector: string;
  readonly connection?: string;
  /** venue connector 才有；外部服务没有网络这一维。 */
  readonly network?: ToolNetwork;
  readonly truncated?: Truncated;
}

export interface ConnectorReadOutput {
  readonly output: unknown;
  /**
   * 输出里有非空的 (c) 字段（含 (b) 降级）：本次结果把 untrusted 内容带进了上下文（ADR-0220 §2），记一条来源（ADR-0292 §1）；否则空。
   */
  readonly taintSources: readonly TaintSource[];
}

/** 这次读的出处：污染时记进来源（`connector` / `connection` 取外壳）。 */
export interface ConnectorReadOrigin {
  /**
   * venue connector（HL）的自由文本记 `venue_text`，其余官方目录 connector 记 `connector`，所有者自加 MCP 记 `mcp`（ADR-0293 §5 /
   * ADR-0292 §1）。
   */
  readonly kind: "venue_text" | "connector" | "mcp";
  /** 对方对象的 id / URL（邮件 id、页面 id……）；没有更细的对象时用 tool 名。不放正文。 */
  readonly ref: string;
}

/**
 * body（含 `cards`）+ 外壳 → 先按出参 zod 校验（形状漂移在出口失败），再逐字段按信任级处理：(a) 原样；(b) 过白名单原样、
 * 不过降 (c)；(c) 非空即剥伪造标记、裁剪、用本次 `nonce` 包住并污染。
 */
export function buildConnectorReadOutput(
  schema: z.ZodType,
  input: {
    readonly envelope: ConnectorEnvelope;
    readonly body: Readonly<Record<string, unknown>>;
    readonly origin: ConnectorReadOrigin;
    /** 只给测试钉值；缺省每次调用现生成（ADR-0220 §3：nonce 由构建器生成，tool 不能自己决定）。 */
    readonly nonce?: string;
  },
): ConnectorReadOutput {
  const parsed = schema.parse({ ...input.body, ...input.envelope });
  const state = { tainted: false, nonce: input.nonce ?? crypto.randomUUID() };
  const output = sanitize(schema, parsed, state);
  const { envelope, origin } = input;
  return {
    output,
    taintSources: state.tainted
      ? [
          {
            kind: origin.kind,
            connector: envelope.connector,
            ...(envelope.connection === undefined ? {} : { connection: envelope.connection }),
            ref: taintRef(origin.ref),
          },
        ]
      : [],
  };
}

interface SanitizeState {
  tainted: boolean;
  readonly nonce: string;
}

function sanitize(schema: z.ZodType, value: unknown, state: SanitizeState): unknown {
  if (value === null || value === undefined) return value;
  const inner = innerOf(schema);
  if (inner !== undefined) return sanitize(inner, value, state);
  const def = defOf(schema);
  switch (def.type) {
    case "string":
      return typeof value === "string" ? sanitizeText(schema, value, state) : value;
    case "object": {
      if (typeof value !== "object") return value;
      const shape = def.shape ?? {};
      return Object.fromEntries(
        Object.entries(value).map(([key, child]) => {
          const childSchema = shape[key];
          return [key, childSchema === undefined ? child : sanitize(childSchema, child, state)];
        }),
      );
    }
    case "array":
      return Array.isArray(value) && def.element !== undefined
        ? value.map((item) => sanitize(def.element!, item, state))
        : value;
    case "union": {
      const option = (def.options ?? []).find((candidate) => candidate.safeParse(value).success);
      return option === undefined ? value : sanitize(option, value, state);
    }
    default:
      return value;
  }
}

function sanitizeText(schema: z.ZodType, text: string, state: SanitizeState): string {
  const meta = declaredTrustOf(schema);
  if (meta?.trust === "structured") return text;
  if (meta?.trust === "symbol" && symbolPatternOf(meta).test(text)) return text;
  if (text === "") return text;
  state.tainted = true;
  const maxChars =
    meta?.trust === "symbol"
      ? SYMBOL_FALLBACK_MAX_CHARS
      : (meta?.maxChars ?? UNTRUSTED_TEXT_DEFAULT_MAX_CHARS);
  return wrapUntrustedContent(text, state.nonce, maxChars);
}
