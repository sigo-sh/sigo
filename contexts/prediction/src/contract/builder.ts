import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { BUILDER_API_BASE } from "./base";

/**
 * Polymarket builder 密钥的每请求 HMAC 签名（ADR-0068）。鉴权 = users 会话 Bearer（头，不进描述符）。
 *
 * 🔴 **请求 / 响应逐字节冻结**（ADR-0070 D6）：relayer 在校验它。服务端按白名单（`{method, path}` + body 结构）判，
 * 名单外 403；入参缺必填 = 400。响应四个头名是 Polymarket SDK 约定，调用方原样转给 relayer。
 */
export const builderSignEndpoint = defineEndpoint({
  method: "POST",
  path: `${BUILDER_API_BASE}/sign`,
  request: z.strictObject({
    method: z.string(),
    path: z.string(),
    body: z.exactOptional(z.string()),
  }),
  response: z.object({
    POLY_BUILDER_API_KEY: z.string(),
    POLY_BUILDER_TIMESTAMP: z.string(),
    POLY_BUILDER_PASSPHRASE: z.string(),
    POLY_BUILDER_SIGNATURE: z.string(),
  }),
  errors: ["signing not configured", "method and path are required strings", "invalid json"],
  examples: [
    {
      name: "sign an order post",
      request: {
        method: "POST",
        path: "/order",
        body: '{"order":{"salt":1},"owner":"k","orderType":"GTC"}',
      },
      response: {
        POLY_BUILDER_API_KEY: "019a-key",
        POLY_BUILDER_TIMESTAMP: "1763539200",
        POLY_BUILDER_PASSPHRASE: "passphrase",
        POLY_BUILDER_SIGNATURE: "c2lnbmF0dXJl",
      },
    },
    {
      name: "bodyless request",
      request: { method: "GET", path: "/tick-size" },
      response: {
        POLY_BUILDER_API_KEY: "019a-key",
        POLY_BUILDER_TIMESTAMP: "1763539201",
        POLY_BUILDER_PASSPHRASE: "passphrase",
        POLY_BUILDER_SIGNATURE: "c2lnbmF0dXJlMg==",
      },
    },
  ],
});
