import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

/**
 * 加密预付通道（ADR-0236 修订，SIGLA-1932）的 HTTP 端点。订单是用户私有资源，挂在 users 的 `/me` 下
 * （`/api/user/v1/me/billing/crypto-orders`），鉴权 = users 会话 Bearer（头，不进描述符）。
 *
 * 下单幂等：`operationId` 是客户端生成的 ULID，同一个 `operationId` 重放回同一张单（`orderId` 相同）。
 * 成功码恒 201（contract-kit 每个描述符只有一个成功码；重放与首次的区别由调用方看 `orderId` / `createdAt` 即可）。
 * 通道未配置 / BILLING_DB 未绑 = 503 `SERVICE_UNAVAILABLE`。
 */
export const CRYPTO_ORDERS_PATH = "/api/user/v1/me/billing/crypto-orders";

/** 26 字符 Crockford base32，首位 0–7（= shared-kernel 的 `isUlid`；ULID 规范的 48 位时间戳上限）。 */
const ULID = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

/** 回执 = 订单行本身（ADR-0236 修订 决策 20）。 */
const cryptoOrderReceipt = z.object({
  orderId: z.string(),
  priceId: z.string(),
  network: z.enum(["mainnet", "testnet"]),
  asset: z.literal("USDC"),
  /** 应付额：十进制字符串（金融算术：调用方用 BigNumber，不经浮点）。 */
  expectedAmount: z.string(),
  /** 收款地址（小写 0x）。 */
  payToAddress: z.string(),
  /** `pending` / `paid` / `credited` / `underpaid` / `expired` / `canceled`；调用方对未知值按「未到账」处理。 */
  status: z.string(),
  createdAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
});

const EXAMPLE_RECEIPT = {
  orderId: "01JD3Z8V6Q0K4W5R7T9X1B2C3D",
  priceId: "price_pro_monthly_crypto",
  network: "testnet",
  asset: "USDC",
  expectedAmount: "20.000137",
  payToAddress: "0x8a9b0c1d2e3f405162738495a6b7c8d9e0f1a2b3",
  status: "pending",
  createdAt: "2026-11-19T08:00:00.000Z",
  expiresAt: "2026-11-19T08:30:00.000Z",
} as const;

export const placeCryptoOrderEndpoint = defineEndpoint({
  method: "POST",
  path: CRYPTO_ORDERS_PATH,
  status: 201,
  request: z.strictObject({
    priceId: z.string().min(1).max(64),
    operationId: z.string().regex(ULID),
  }),
  response: cryptoOrderReceipt,
  errors: ["PRICE_NOT_FOUND", "PRICE_NOT_AVAILABLE", "SERVICE_UNAVAILABLE"],
  examples: [
    {
      name: "place a pro monthly order",
      request: { priceId: "price_pro_monthly_crypto", operationId: "01JD3Z8V6Q0K4W5R7T9X1B2C3D" },
      response: EXAMPLE_RECEIPT,
    },
  ],
});

export const getCryptoOrderEndpoint = defineEndpoint({
  method: "GET",
  path: `${CRYPTO_ORDERS_PATH}/:orderId`,
  request: z.strictObject({ orderId: z.string().min(1).max(64) }),
  response: cryptoOrderReceipt,
  errors: ["ORDER_NOT_FOUND", "SERVICE_UNAVAILABLE"],
  examples: [
    {
      name: "poll a pending order",
      request: { orderId: "01JD3Z8V6Q0K4W5R7T9X1B2C3D" },
      response: EXAMPLE_RECEIPT,
    },
    {
      name: "credited",
      request: { orderId: "01JD3Z8V6Q0K4W5R7T9X1B2C3D" },
      response: { ...EXAMPLE_RECEIPT, status: "credited" },
    },
  ],
});
