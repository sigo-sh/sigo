import { getToolName, isToolUIPart, type UIMessage } from "ai";
import type { z } from "zod";

import {
  declaredTrustOf,
  defOf,
  EMAIL_TEXT_PATTERN,
  innerOf,
  taintRef,
  type TaintSource,
  type ToolContract,
} from "@sigla/agent-tooling";
import { isRecord } from "@sigla/shared-kernel/server";

// connector 内容留存（ADR-0299 §1–§4，SIGLA-2398）：对方服务是内容的权威源，线程里非 venue connector tool part 的 (b)(c) 字段只是缓存——
// 写入满 30 天换「已过期」占位，断开连接即换「已移除」占位；(a) 字段（对象 id、时间、计数、枚举）、tool 名、调用入参里的 id 类字段留下。
// 纯函数：按 tool 契约逐字段判，输出按出参 schema 的信任声明（ADR-0292 §2），入参按入参 schema 的形状（有 format / 正则约束的标识留，
// 自由文本与邮箱换）。写 tool 的即时输出（确认卡）同样处理：意图里的入参、卡上的事件标题 / 账号 / 警示都换。

/** 一个 UTC 日的毫秒数。 */
const DAY_MS = 86_400_000;

/** 正文留存天数缺省值（ADR-0299 §2）：KV 只许调短。 */
export const CONNECTOR_CONTENT_TTL_DAYS = 30;

/** KV 给的天数只许调短：缺省 / 非法 / 比缺省长 → 缺省。 */
export function connectorContentTtlMs(configuredDays: number | undefined): number {
  const days =
    configuredDays === undefined || !(configuredDays >= 1)
      ? CONNECTOR_CONTENT_TTL_DAYS
      : Math.min(configuredDays, CONNECTOR_CONTENT_TTL_DAYS);
  return days * DAY_MS;
}

/** 30 天到期的占位（不写别名、发件人、标题）。 */
export function contentExpiredText(connectorTitle: string, readAt: string): string {
  return `[Content from ${connectorTitle} expired. Read at ${readAt}. Call the tool again if needed.]`;
}

/** 断开连接的占位。 */
export function contentRemovedText(connectorTitle: string): string {
  return `[Content from ${connectorTitle} removed when the connection was disconnected.]`;
}

/**
 * 污染来源 `ref` 只留对象 id（ADR-0299 §2）：去掉里面的邮箱地址（如 `alice@corp.com:evt123` → `evt123`）。纯 id / tool 名原样。
 */
export function taintRefIdOnly(ref: string): string {
  return taintRef(
    ref
      .split(":")
      .filter((segment) => !segment.includes("@"))
      .join(":"),
  );
}

/** connector 来源（官方目录 / 自加 MCP）的 `ref` 只留 id；其余来源原样。 */
export function taintSourcesIdOnly(sources: readonly TaintSource[]): TaintSource[] {
  return sources.map((source) =>
    source.kind === "connector" || source.kind === "mcp"
      ? { ...source, ref: taintRefIdOnly(source.ref) }
      : source,
  );
}

const EMAIL_PATTERN_SOURCE = EMAIL_TEXT_PATTERN.source;

/** 出参里一个字符串节点留不留：(a) 留；带自身格式白名单的 (b)（对象 id）值过白名单且不是邮箱才留；其余换。 */
function keepsOutputText(schema: z.ZodType, text: string): boolean {
  const meta = declaredTrustOf(schema);
  if (meta?.trust === "structured") return true;
  if (meta?.trust !== "symbol" || meta.pattern === undefined) return false;
  if (meta.pattern === EMAIL_PATTERN_SOURCE || text.includes("@")) return false;
  return new RegExp(meta.pattern).test(text);
}

/** 入参里一个字符串节点留不留：有 format（时间 / 日期）且不是邮箱、或有正则约束且值不是邮箱 → 标识，留；自由文本换。 */
function keepsInputText(schema: z.ZodType, text: string): boolean {
  const def = defOf(schema) as ReturnType<typeof defOf> & {
    readonly checks?: readonly { readonly _zod: { readonly def: { readonly format?: string } } }[];
  };
  if (text.includes("@")) return false;
  if (def.format !== undefined) return def.format !== "email";
  return (def.checks ?? []).some((check) => check._zod.def.format === "regex");
}

function walk(
  schema: z.ZodType | undefined,
  value: unknown,
  keepText: (schema: z.ZodType, text: string) => boolean,
  placeholder: string,
): unknown {
  if (value === null || value === undefined) return value;
  if (schema === undefined) return redactUntyped(value, placeholder);
  const inner = innerOf(schema);
  if (inner !== undefined) return walk(inner, value, keepText, placeholder);
  const def = defOf(schema);
  switch (def.type) {
    case "string":
      return typeof value === "string" && !keepText(schema, value) && value !== ""
        ? placeholder
        : value;
    case "object": {
      if (!isRecord(value)) return value;
      const shape = def.shape ?? {};
      return Object.fromEntries(
        Object.entries(value).map(([key, child]) => [
          key,
          walk(shape[key], child, keepText, placeholder),
        ]),
      );
    }
    case "array":
      return Array.isArray(value)
        ? value.map((item) => walk(def.element, item, keepText, placeholder))
        : value;
    case "union": {
      const option = (def.options ?? []).find((candidate) => candidate.safeParse(value).success);
      return option === undefined
        ? redactUntyped(value, placeholder)
        : walk(option, value, keepText, placeholder);
    }
    default:
      return value;
  }
}

/** 没有 schema 的节点：字符串一律换，数字 / 布尔留，对象与数组逐项。 */
function redactUntyped(value: unknown, placeholder: string): unknown {
  if (typeof value === "string") return value === "" ? value : placeholder;
  if (Array.isArray(value)) return value.map((item) => redactUntyped(item, placeholder));
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, redactUntyped(child, placeholder)]),
    );
  }
  return value;
}

/** 入参（含选连接的 `connection` 别名：别名也不留）。 */
export function redactConnectorInput(
  contract: ToolContract,
  input: unknown,
  placeholder: string,
): unknown {
  return walk(contract.input, input, keepsInputText, placeholder);
}

/** 写 tool 即时输出 / 失败输出里由 Sigla 写的、不含对方内容的键（原样留）。 */
const APP_OUTPUT_KEYS = new Set([
  "status",
  "approvalId",
  "kind",
  "reasonCodes",
  "executionTargets",
  "deadline",
  "duplicate",
  "approvalStatus",
  "error",
]);

/**
 * 输出：读 tool 按出参 schema；写 tool 的即时输出按形状——`intent.args` 按入参 schema、`preview` 只留枚举与 id 类键、`taintSources`
 * 只留 id、`result` 只留对象 id；失败输出 `{ error, message, cards }` 的说明与卡（含别名）换掉。
 */
export function redactConnectorOutput(
  contract: ToolContract,
  output: unknown,
  placeholder: string,
): unknown {
  if (!isRecord(output)) return walk(contract.output, output, keepsOutputText, placeholder);
  if (typeof output["error"] === "string") {
    return { error: output["error"], message: placeholder, cards: [] };
  }
  if (contract.output !== undefined && !("approvalId" in output)) {
    return walk(contract.output, output, keepsOutputText, placeholder);
  }
  return Object.fromEntries(
    Object.entries(output).flatMap(([key, value]): [string, unknown][] => {
      if (APP_OUTPUT_KEYS.has(key)) return [[key, value]];
      switch (key) {
        case "intent":
          return [[key, redactIntent(contract, value, placeholder)]];
        case "preview":
          return [[key, redactPreview(value, placeholder)]];
        case "taintSources":
          return Array.isArray(value)
            ? [[key, taintSourcesIdOnly(value as TaintSource[])]]
            : [[key, value]];
        case "result":
          return [[key, redactResult(value, placeholder)]];
        case "message":
          // 回给模型的说明是 Sigla 的固定句子，不含对方内容
          return [[key, value]];
        default:
          return [[key, redactUntyped(value, placeholder)]];
      }
    }),
  );
}

function redactIntent(contract: ToolContract, intent: unknown, placeholder: string): unknown {
  if (!isRecord(intent)) return intent;
  return { ...intent, args: walk(contract.input, intent["args"], keepsInputText, placeholder) };
}

/** 确认卡预览：枚举 / 布尔 / 计数 / 时间 / 日历 id 留；标题、别名、外部账号、警示换。 */
function redactPreview(preview: unknown, placeholder: string): unknown {
  if (!isRecord(preview)) return preview;
  const current = preview["current"];
  const connection = preview["connection"];
  const { warnings: _warnings, ...rest } = preview;
  return {
    ...rest,
    ...(isRecord(connection)
      ? {
          connection: {
            ...connection,
            alias: placeholder,
            externalAccount: connection["externalAccount"] === null ? null : placeholder,
          },
        }
      : {}),
    ...(isRecord(current) ? { current: { ...current, title: placeholder } } : {}),
    ...(typeof preview["calendar"] === "string" && preview["calendar"].includes("@")
      ? { calendar: placeholder }
      : {}),
  };
}

function redactResult(result: unknown, placeholder: string): unknown {
  if (!isRecord(result)) return result;
  return Object.fromEntries(
    Object.entries(result).map(([key, value]) => [
      key,
      key === "ok" || key === "objectId" || key === "error"
        ? value
        : redactUntyped(value, placeholder),
    ]),
  );
}

/**
 * 一条消息里这些 tool 调用的 tool part 换占位（入参与输出 / 错误）。`contractOf` 认不出的 tool 原样（调用方只给 connector tool）。
 * 回换完的消息与换了几个；没换回 null。
 */
export function redactConnectorToolParts(
  message: UIMessage,
  toolCallIds: ReadonlyMap<string, string>,
  contractOf: (toolName: string) => ToolContract | undefined,
): { readonly message: UIMessage; readonly redacted: number } | null {
  let redacted = 0;
  const parts = message.parts.map((part): UIMessage["parts"][number] => {
    if (!isToolUIPart(part)) return part;
    const placeholder = toolCallIds.get(part.toolCallId);
    const contract = contractOf(getToolName(part));
    if (placeholder === undefined || contract === undefined) return part;
    redacted += 1;
    const input = redactConnectorInput(contract, part.input, placeholder);
    switch (part.state) {
      case "output-available":
        return {
          ...part,
          input,
          output: redactConnectorOutput(contract, part.output, placeholder),
        };
      case "output-error":
        return { ...part, input, errorText: placeholder };
      default:
        return { ...part, input };
    }
  });
  return redacted === 0 ? null : { message: { ...message, parts }, redacted };
}
