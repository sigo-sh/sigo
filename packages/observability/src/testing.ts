/**
 * `@sigla/observability/testing`：接线测试的摆设（ADR-0317 §3 机检第二层）。
 * 各壳 / Worker 用假 transport 初始化**真** SDK，断言出境 envelope 不含金丝雀。
 */
import { createTransport, startSpan, type Transport } from "@sentry/core";

import {
  createSentryCriticalPathTracer,
  installCriticalPathTracer,
  type MinimalStartSpan,
} from "./criticalPath";
import { EMPTY_TRACE_CARRIER, type TraceCarrier } from "./traceCarrier";

export { CANARIES, leakedCanaries } from "./canaries";

export interface RecordingTransport {
  /** 传给 SDK 的 `transport` 选项。 */
  readonly transport: (options: Parameters<typeof createTransport>[0]) => Transport;
  /** 已发出的 envelope 原文（按到达顺序）。 */
  readonly envelopes: string[];
}

/** 不出网、只记录 envelope 原文的 transport。 */
export function createRecordingTransport(): RecordingTransport {
  const envelopes: string[] = [];
  const decoder = new TextDecoder();
  return {
    envelopes,
    transport: (options) =>
      createTransport(options, (request) => {
        envelopes.push(
          typeof request.body === "string" ? request.body : decoder.decode(request.body),
        );
        return Promise.resolve({ statusCode: 200 });
      }),
  };
}

/** envelope 里各 item 的头与载荷（JSON 行解析；非 JSON 的附件行跳过）。 */
export function envelopeItems(envelope: string): {
  header: Record<string, unknown>;
  items: unknown[];
} {
  const [header, ...rest] = envelope
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as Record<string, unknown>];
      } catch {
        return [];
      }
    });
  return { header: header ?? {}, items: rest };
}

/** 接线测试读的错误事件形状。 */
export interface RecordedErrorEvent {
  readonly exception?: { readonly values?: readonly { readonly value?: string }[] };
  readonly contexts?: { readonly trace?: { readonly trace_id?: string } };
}

/**
 * 从 envelope 列表里找出首个错误事件（带 `exception` 的 item）；给了 `marker` 时只认异常消息含它的那条。
 * Worker SDK 每个 isolate 只建一个 client（首个 transport 被沿用），同一测试文件的多个用例共用一个
 * 记录 transport，靠 marker 区分各用例的事件。
 */
export function findErrorEvent(
  envelopes: readonly string[],
  marker?: string,
): RecordedErrorEvent | undefined {
  for (const envelope of envelopes) {
    for (const item of envelopeItems(envelope).items) {
      if (typeof item !== "object" || item === null || !("exception" in item)) continue;
      const event = item as RecordedErrorEvent;
      if (!marker || event.exception?.values?.some((value) => value.value?.includes(marker))) {
        return event;
      }
    }
  }
  return undefined;
}

/** 测试里直接调 RPC 入口时的末位参数：空 carrier = 被调方开新 trace（同调用方没有活动 span）。 */
export const NO_TRACE: TraceCarrier = EMPTY_TRACE_CARRIER;

/** 接线测试读的 span 形状（SDK v11 以 span v2 item 出境：`{ version: 2, items: [span…] }`）。 */
export interface RecordedSpan {
  readonly name: string;
  readonly trace_id: string;
  readonly span_id: string;
  readonly parent_span_id?: string;
}

/** 从 envelope 列表里找出名为 `name` 的 span（同名多次时取最近的一条）。 */
export function findSpan(envelopes: readonly string[], name: string): RecordedSpan | undefined {
  let found: RecordedSpan | undefined;
  for (const envelope of envelopes) {
    for (const item of envelopeItems(envelope).items) {
      if (typeof item !== "object" || item === null || !("items" in item)) continue;
      const spans = (item as { readonly items: unknown }).items;
      if (!Array.isArray(spans)) continue;
      for (const span of spans as RecordedSpan[]) if (span.name === name) found = span;
    }
  }
  return found;
}

/** 关键路径 span 记录（`recordCriticalSpans`）里的一条。 */
export interface RecordedCriticalSpan {
  readonly name: string;
  readonly op: string;
  /** 1 = ok，2 = error（`internal_error`）。 */
  status?: number;
  readonly attributes: Record<string, string>;
}

/**
 * 装一个不依赖 SDK 的关键路径 tracer，记录每个 span 的名字、状态与属性（SIG-60 的单测用）。
 * 用完调 `uninstall()` 复原。
 */
export function recordCriticalSpans(): {
  readonly spans: RecordedCriticalSpan[];
  readonly uninstall: () => void;
} {
  const spans: RecordedCriticalSpan[] = [];
  const startSpan: MinimalStartSpan = (options, callback) => {
    const span: RecordedCriticalSpan = {
      name: options.name,
      op: options.op,
      attributes: { ...options.attributes },
    };
    spans.push(span);
    return callback({
      setStatus: ({ code }) => {
        span.status = code;
      },
      setAttribute: (key, value) => {
        span.attributes[key] = value;
      },
    });
  };
  return {
    spans,
    uninstall: installCriticalPathTracer(createSentryCriticalPathTracer(startSpan)),
  };
}

/**
 * 金丝雀 span（SIG-45 review #11）：在当前 client 下开一个**独立 segment** 的 span，属性原样塞进调用方给的值（通常是金丝雀），
 * 用来证明出境前的 span 脱敏钩子挂得上——流式（`beforeSendSpan`）与 static（`beforeSendTransaction`）都要拦住。
 * 经本包同版本的 `@sentry/core`（全局 carrier 按版本共享），对 `/browser`、`/cloudflare` 的 client 生效。
 */
export function emitRawSpan(name: string, attributes: Readonly<Record<string, string>>): void {
  startSpan({ name, op: "test.raw", attributes: { ...attributes }, forceTransaction: true }, () => {
    /* 立即结束 */
  });
}
