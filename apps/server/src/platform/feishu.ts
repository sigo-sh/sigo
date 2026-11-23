// 飞书自定义机器人 webhook（SIG-60）：Sentry 告警中继推到运营群。写法同 Bot 的红线告警与 `apps/strategy/src/platform/feishu.ts`
//（不跨 app import）；secret 名也同 Bot：`FEISHU_REDLINE_WEBHOOK`，机器人开了签名校验再加 `FEISHU_REDLINE_SECRET`。

export interface FeishuWebhook {
  readonly url: string;
  /** 自定义机器人开了「签名校验」才有。 */
  readonly secret?: string | undefined;
}

async function feishuSign(timestamp: string, secret: string): Promise<string> {
  // 飞书签名：以 `timestamp + "\n" + secret` 为 HMAC-SHA256 的 key、对空串签名，再 base64。
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`${timestamp}\n${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new Uint8Array());
  return btoa(String.fromCharCode(...new Uint8Array(signature)));
}

/** POST 一条文本消息。飞书业务错误也回 HTTP 200，要看 body 的 `code`。 */
export async function postFeishuText(
  webhook: FeishuWebhook,
  text: string,
  nowMs: number,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
): Promise<void> {
  const timestamp = String(Math.floor(nowMs / 1000));
  const body = {
    ...(webhook.secret ? { timestamp, sign: await feishuSign(timestamp, webhook.secret) } : {}),
    msg_type: "text",
    content: { text },
  };
  const response = await fetcher(webhook.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = (await response.json().catch(() => null)) as { code?: unknown } | null;
  if (!response.ok || result?.code !== 0) {
    throw new Error(
      `feishu webhook rejected (http ${response.status}, code ${String(result?.code)})`,
    );
  }
}
