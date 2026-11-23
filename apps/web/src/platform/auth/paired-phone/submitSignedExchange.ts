import { createRawExchangeTransport } from "@sigla/shared-kernel";
import type { SignedExchangeBody } from "@sigla/users";

import { platformRuntime } from "@/boot/platformRuntime";

/**
 * 把手机已签的 HL user-signed action 原样提交 `/exchange`（配对批次的 approveAgent / approveBuilderFee），走 SDK transport。
 * 请求体 = `{ action, nonce, signature }`，不改写（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint）。
 */
export async function submitSignedExchange(body: SignedExchangeBody): Promise<void> {
  const result = await createRawExchangeTransport(platformRuntime.network).request<{
    status?: unknown;
    response?: unknown;
  }>("exchange", body);
  // HL 拒绝时 `response` 是原文（如名额满 `Too many extra agents …`），原样透出给调用方展示。
  if (result.status !== "ok")
    throw new Error(
      typeof result.response === "string"
        ? result.response
        : `HL rejected ${String(body.action["type"])}`,
    );
}
