/**
 * 事件与 breadcrumb 的白名单脱敏（ADR-0317 §3）：**按字段登记放行，其余一律丢弃**。
 *
 * 不是在原事件上删敏感字段（黑名单漏一个新字段就外泄），而是从空对象起只拷登记过的字段。
 * SDK 往事件里新加任何字段，默认都出不了境。自由文本字段（消息、路由名、span 描述、URL）再过 {@link maskText}。
 *
 * 纯函数、零 SDK 运行时依赖（只用类型）：两壳与三个 Worker 经 `buildSentryOptions` 接到
 * `beforeSend` / `beforeSendTransaction` / `beforeBreadcrumb`，同一实现。
 */
import type {
  Breadcrumb,
  Contexts,
  DebugMeta,
  Event,
  Exception,
  SpanJSON,
  StackFrame,
  StreamedSpanJSON,
} from "@sentry/core";

import { CRITICAL_SPAN_ATTRIBUTES } from "./criticalPath";
import { maskText, scrubUrl } from "./mask";

export { maskText, scrubUrl } from "./mask";

/**
 * 允许出境的 tag 键。值仍过遮蔽。`event` / `kind` / `errorClass` 是 Worker 上报时的低基数枚举（事件名、推送意图种类、错误类，
 * SIG-56），不放 id 与内容。
 */
const REGISTERED_TAGS = ["runtime", "network", "event", "kind", "errorClass"] as const;

/** 允许出境的 contexts：键 → 放行的字段。 */
const REGISTERED_CONTEXTS: Readonly<Record<string, readonly string[]>> = {
  trace: ["trace_id", "span_id", "parent_span_id", "op", "status", "origin"],
  runtime: ["name", "version"],
  browser: ["name", "version"],
  os: ["name", "version"],
  // httpClientIntegration 给失败请求事件挂的响应上下文：只留状态码，头 / cookie / body 丢弃。
  response: ["status_code"],
};

/** 哈希用户 id 的形状（`hashUserId` 产出 16 hex）；不是这个形状的 `user.id` 一律丢弃。 */
const HASHED_USER_ID = /^[0-9a-f]{16}$/;

/** 关键路径 span 登记过的业务属性（`failure_kind` / `outcome` / `coin`，SIG-60），值仍过遮蔽。 */
const REGISTERED_SPAN_ATTRIBUTES: ReadonlySet<string> = new Set(CRITICAL_SPAN_ATTRIBUTES);

/**
 * span / trace 的 `data`（流式 span 的 `attributes`）只留 SDK 自己的 `sentry.*` 原语属性（op / source / sample_rate /
 * release / environment）与关键路径登记的属性，其余业务属性全丢。
 */
function scrubSpanData(
  data: Record<string, unknown> | undefined,
): Record<string, string | number | boolean> {
  const kept: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(data ?? {})) {
    if (!key.startsWith("sentry.") && !REGISTERED_SPAN_ATTRIBUTES.has(key)) continue;
    if (typeof value === "string") kept[key] = maskText(value);
    else if (typeof value === "number" || typeof value === "boolean") kept[key] = value;
  }
  return kept;
}

function pick<T extends object>(source: T | undefined, keys: readonly string[]): Partial<T> {
  const picked: Record<string, unknown> = {};
  if (!source) return picked as Partial<T>;
  for (const key of keys) {
    const value = (source as Record<string, unknown>)[key];
    if (value === undefined) continue;
    picked[key] = typeof value === "string" ? maskText(value) : value;
  }
  return picked as Partial<T>;
}

function scrubContexts(contexts: Contexts | undefined): Contexts | undefined {
  if (!contexts) return undefined;
  const kept: Contexts = {};
  for (const [name, fields] of Object.entries(REGISTERED_CONTEXTS)) {
    const context = contexts[name];
    if (!context) continue;
    kept[name] = pick(context, fields);
  }
  const traceData = contexts.trace?.data;
  if (kept.trace && traceData) kept.trace = { ...kept.trace, data: scrubSpanData(traceData) };
  return kept;
}

/** 栈帧只留文件 / 函数 / 行列（ADR-0317 §3）：`vars`、源码行上下文丢弃，文件 URL 去 query。 */
function scrubFrame(frame: StackFrame): StackFrame {
  const kept: StackFrame = {};
  if (frame.filename !== undefined) kept.filename = scrubUrl(frame.filename);
  if (frame.abs_path !== undefined) kept.abs_path = scrubUrl(frame.abs_path);
  if (frame.module !== undefined) kept.module = maskText(frame.module);
  if (frame.function !== undefined) kept.function = maskText(frame.function);
  if (frame.lineno !== undefined) kept.lineno = frame.lineno;
  if (frame.colno !== undefined) kept.colno = frame.colno;
  if (frame.in_app !== undefined) kept.in_app = frame.in_app;
  if (frame.platform !== undefined) kept.platform = frame.platform;
  return kept;
}

function scrubException(exception: Exception): Exception {
  const kept: Exception = {};
  if (exception.type !== undefined) kept.type = maskText(exception.type);
  if (exception.value !== undefined) kept.value = maskText(exception.value);
  const mechanism = exception.mechanism;
  if (mechanism) {
    // mechanism.data 是 SDK 各集成随手塞的上下文（含事件处理器参数），只留类型、是否被处理与异常组结构字段。
    kept.mechanism = { type: mechanism.type };
    for (const key of [
      "handled",
      "synthetic",
      "is_exception_group",
      "exception_id",
      "parent_id",
      "source",
    ] as const) {
      if (mechanism[key] !== undefined) Object.assign(kept.mechanism, { [key]: mechanism[key] });
    }
  }
  const frames = exception.stacktrace?.frames;
  if (frames) kept.stacktrace = { frames: frames.map(scrubFrame) };
  return kept;
}

function scrubSpan(span: SpanJSON): SpanJSON {
  return {
    span_id: span.span_id,
    trace_id: span.trace_id,
    ...(span.parent_span_id !== undefined && { parent_span_id: span.parent_span_id }),
    ...(span.op !== undefined && { op: span.op }),
    ...(span.origin !== undefined && { origin: span.origin }),
    ...(span.description !== undefined && { description: maskText(span.description) }),
    status: span.status,
    start_timestamp: span.start_timestamp,
    ...(span.timestamp !== undefined && { timestamp: span.timestamp }),
    data: scrubSpanData(span.data),
  };
}

/**
 * 流式 span（SDK v11 默认 `traceLifecycle: "stream"`，span 以 v2 item 出境、不经 `beforeSendTransaction`）的白名单脱敏，
 * 接 `beforeSendSpan`。SDK 约定该钩子不能丢弃 span，只能改写：从空对象起只拷登记字段，名字过遮蔽，links 丢弃。
 */
export function scrubStreamedSpan(span: StreamedSpanJSON): StreamedSpanJSON {
  return {
    trace_id: span.trace_id,
    span_id: span.span_id,
    ...(span.parent_span_id !== undefined && { parent_span_id: span.parent_span_id }),
    name: maskText(span.name),
    start_timestamp: span.start_timestamp,
    ...(span.end_timestamp !== undefined && { end_timestamp: span.end_timestamp }),
    status: span.status,
    is_segment: span.is_segment,
    attributes: scrubSpanData(span.attributes),
  };
}

/** source map / debug id 映射：只留类型、debug id 与去 query 的产物路径。 */
function scrubDebugMeta(debugMeta: DebugMeta | undefined): DebugMeta | undefined {
  const images = debugMeta?.images;
  if (!images) return undefined;
  return {
    images: images.map((image) => ({
      type: image.type,
      ...("debug_id" in image && { debug_id: image.debug_id }),
      ...("code_file" in image &&
        typeof image.code_file === "string" && { code_file: scrubUrl(image.code_file) }),
    })) as NonNullable<DebugMeta["images"]>,
  };
}

function scrubTags(tags: Event["tags"]): Event["tags"] {
  if (!tags) return undefined;
  const kept: NonNullable<Event["tags"]> = {};
  for (const key of REGISTERED_TAGS) {
    const value = tags[key];
    if (value !== undefined) kept[key] = typeof value === "string" ? maskText(value) : value;
  }
  return kept;
}

/**
 * envelope 头的 `trace`（dynamic sampling context）在发送时由 SDK 从 `sdkProcessingMetadata` 读出——
 * 它不进事件 JSON，但进 envelope，里面的 `transaction` 是未遮蔽的路由名，这里一并遮蔽。
 */
function scrubProcessingMetadata(
  metadata: Event["sdkProcessingMetadata"],
): Event["sdkProcessingMetadata"] {
  if (!metadata) return undefined;
  const dsc = metadata["dynamicSamplingContext"] as Record<string, unknown> | undefined;
  if (typeof dsc?.["transaction"] !== "string") return metadata;
  return {
    ...metadata,
    dynamicSamplingContext: { ...dsc, transaction: maskText(dsc["transaction"]) },
  };
}

/** 事件白名单脱敏。异常 / 消息 / transaction 三类事件同一入口；返回新对象，不改入参。 */
export function scrubEvent<T extends Event>(event: T): T | null {
  const kept: Event = {};
  for (const key of [
    "event_id",
    "timestamp",
    "start_timestamp",
    "level",
    "platform",
    "release",
    "dist",
    "environment",
    "type",
    "transaction_info",
  ] as const) {
    if (event[key] !== undefined) Object.assign(kept, { [key]: event[key] });
  }
  if (event.sdk) {
    kept.sdk = {
      ...(event.sdk.name !== undefined && { name: event.sdk.name }),
      ...(event.sdk.version !== undefined && { version: event.sdk.version }),
    };
  }
  if (event.message !== undefined) kept.message = maskText(event.message);
  if (event.logentry?.message !== undefined)
    kept.logentry = { message: maskText(event.logentry.message) };
  if (event.transaction !== undefined) kept.transaction = maskText(event.transaction);
  if (event.exception?.values)
    kept.exception = { values: event.exception.values.map(scrubException) };
  if (event.request) {
    kept.request = {
      ...(event.request.method !== undefined && { method: event.request.method }),
      ...(event.request.url !== undefined && { url: scrubUrl(event.request.url) }),
    };
  }
  if (event.user?.id !== undefined && HASHED_USER_ID.test(String(event.user.id))) {
    kept.user = { id: event.user.id };
  }
  const tags = scrubTags(event.tags);
  if (tags) kept.tags = tags;
  const contexts = scrubContexts(event.contexts);
  if (contexts) kept.contexts = contexts;
  if (event.spans) kept.spans = event.spans.map(scrubSpan);
  if (event.measurements) kept.measurements = event.measurements;
  const debugMeta = scrubDebugMeta(event.debug_meta);
  if (debugMeta) kept.debug_meta = debugMeta;
  if (event.breadcrumbs) {
    kept.breadcrumbs = event.breadcrumbs
      .map(scrubBreadcrumb)
      .filter((crumb): crumb is Breadcrumb => crumb !== null);
  }
  const metadata = scrubProcessingMetadata(event.sdkProcessingMetadata);
  if (metadata) kept.sdkProcessingMetadata = metadata;
  return kept as T;
}

/** 放行的 breadcrumb 类别：导航与网络请求。console（ADR-0317 §3）、ui.click（选择器里可能带文案）与自定义类别丢弃。 */
const HTTP_CATEGORIES = new Set(["fetch", "xhr", "http"]);

function base(crumb: Breadcrumb): Breadcrumb {
  return {
    ...(crumb.category !== undefined && { category: crumb.category }),
    ...(crumb.type !== undefined && { type: crumb.type }),
    ...(crumb.level !== undefined && { level: crumb.level }),
    ...(crumb.timestamp !== undefined && { timestamp: crumb.timestamp }),
  };
}

const asString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/** breadcrumb 白名单脱敏：不在放行类别里的返回 `null`（SDK 约定 = 丢弃）。 */
export function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb | null {
  const data: Readonly<Record<string, unknown>> = crumb.data ?? {};
  if (crumb.category === "navigation") {
    const from = asString(data["from"]);
    const to = asString(data["to"]);
    return {
      ...base(crumb),
      data: {
        ...(from !== undefined && { from: scrubUrl(from) }),
        ...(to !== undefined && { to: scrubUrl(to) }),
      },
    };
  }
  if (crumb.category !== undefined && HTTP_CATEGORIES.has(crumb.category)) {
    const method = asString(data["method"]);
    const url = asString(data["url"]);
    const status = data["status_code"];
    return {
      ...base(crumb),
      data: {
        ...(method !== undefined && { method }),
        ...(url !== undefined && { url: scrubUrl(url) }),
        ...(typeof status === "number" && { status_code: status }),
      },
    };
  }
  return null;
}
