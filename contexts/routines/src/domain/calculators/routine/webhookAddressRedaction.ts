// 用户把 webhook 地址粘进聊天（ADR-0305 §10）：用户消息落库、进模型之前把令牌段换成占位。只认我方地址形状——hooks 主机名 +
// `/v<n>/<user_id>.<raw>.<mac>`（`routineWebhookSeal.ts`）——不做通用秘密扫描。不自动轮换：会让正在用的 alert 静默失效，
// 只在线程里提示所有者重新生成。

/** 替换令牌段的占位（模型与线程看到的都是它）。英文：库里的文本不随 locale，且 ADR-0059 不许硬编码中文。 */
export const WEBHOOK_ADDRESS_PLACEHOLDER = "[webhook address hidden]";

/**
 * 我方 hooks 主机名：mainnet / testnet + 本地 dev（`hooks.localhost:<port>`）。协议头可有可无（用户可能只粘主机名起的部分）。
 * 令牌三段放宽到「至少 1 个 base64url 字符」：多粘 / 少粘几个字符的残缺地址照样挡住，免得半个令牌漏进模型。
 */
const WEBHOOK_ADDRESS =
  /\b((?:https?:\/\/)?hooks\.(?:testnet\.)?(?:sigla\.pro|localhost)(?::\d{1,5})?\/v[1-9]\d{0,2}\/)[0-9a-fA-F-]{36}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/gi;

export interface RedactedText {
  readonly text: string;
  /** 换掉了至少一处。 */
  readonly redacted: boolean;
}

/** 把文本里每个我方 webhook 地址的令牌段换成占位（主机名与 `/v<n>/` 保留，看得出是哪条地址）；别的 URL 原样。 */
export function redactWebhookAddresses(text: string): RedactedText {
  let redacted = false;
  const next = text.replace(WEBHOOK_ADDRESS, (_match, prefix: string) => {
    redacted = true;
    return `${prefix}${WEBHOOK_ADDRESS_PLACEHOLDER}`;
  });
  return { text: next, redacted };
}

/**
 * 用户消息 metadata 上的标记：这条消息里的 webhook 地址已被隐藏。两壳据此在消息下插一条系统提示（建议到 Routine 设置里重新生成）。
 * 只由服务端写（入口先剥掉客户端自带的同名键）。
 */
export const WEBHOOK_ADDRESS_REDACTED_METADATA_KEY = "webhookAddressRedacted";

/** 这条消息的 metadata 带「地址已隐藏」标记吗。 */
export function webhookAddressRedactedOf(metadata: unknown): boolean {
  return isRecord(metadata) && metadata[WEBHOOK_ADDRESS_REDACTED_METADATA_KEY] === true;
}

/**
 * 入口对客户端提交的消息数组（UIMessage 线上形状）做脱敏：每条 user 消息的 text part 换掉我方地址，换过的那条打上标记；客户端自带的
 * 标记一律剥掉。不是数组 / 不认识的形状原样返回（交给 ThinkChat 自己判）。
 */
export function redactWebhookAddressesInMessages(messages: unknown): unknown {
  if (!Array.isArray(messages)) return messages;
  const list: unknown[] = messages;
  return list.map((message) => {
    if (!isRecord(message) || message["role"] !== "user") return message;
    let redacted = false;
    const parts = Array.isArray(message["parts"])
      ? (message["parts"] as unknown[]).map((part) => {
          if (!isRecord(part) || part["type"] !== "text" || typeof part["text"] !== "string")
            return part;
          const result = redactWebhookAddresses(part["text"]);
          if (!result.redacted) return part;
          redacted = true;
          return { ...part, text: result.text };
        })
      : message["parts"];
    const { [WEBHOOK_ADDRESS_REDACTED_METADATA_KEY]: _forged, ...rest } = isRecord(
      message["metadata"],
    )
      ? message["metadata"]
      : {};
    const metadata = redacted ? { ...rest, [WEBHOOK_ADDRESS_REDACTED_METADATA_KEY]: true } : rest;
    const next: Record<string, unknown> = { ...message, parts };
    if (Object.keys(metadata).length > 0) next["metadata"] = metadata;
    else delete next["metadata"];
    return next;
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
