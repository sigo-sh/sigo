/**
 * 加密预付通道（ADR-0236 修订 2026-11-03，SIGLA-1932）的 server 装配：
 *
 *   POST /api/user/v1/me/billing/crypto-orders       下单（幂等：body.operationId 为客户端 ULID；成功码恒 201）→ 收款地址 + 应付额 + 过期时刻
 *   GET  /api/user/v1/me/billing/crypto-orders/:id   查自己的单（付款页轮询到账）
 *   cron（`*\/5`）：收款地址账本入账 → pending 过期翻转 → 90 天清理
 *
 * `usdSend` 必须 master 签（决策 23），v1 不在壳内签名，付款页只展示让用户自行转账。
 * 配置：`BILLING_CRYPTO_NETWORK`（HL 网络）+ `BILLING_CRYPTO_PAY_TO`（收款地址）；任一缺失或 BILLING_DB 未绑 → 接口 503、cron 跳过。
 */
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";

import {
  CRYPTO_ORDERS_PATH,
  getCryptoOrderEndpoint,
  placeCryptoOrderEndpoint,
} from "@sigla/billing/contract";
import {
  createD1CryptoPrepayStore,
  CryptoOrderError,
  fetchHlPaymentLedgerPage,
  HL_LEDGER_PAGE_LIMIT,
  maintainCryptoOrders,
  placeCryptoOrder,
  syncCryptoLedger,
  type CryptoOrderReceipt,
  type CryptoPrepayConfig,
  type CryptoPrepayDeps,
} from "@sigla/billing/server";
import { mountEndpoint } from "@sigla/contract-kit/hono";
import { isUlid, newUlid } from "@sigla/shared-kernel/server";
import { createD1UserRepository } from "@sigla/users/server";

import type { Env, ServerEnv } from "../../bindings";
import { avatarUrlResolver } from "../users/avatarStorage";
import { followCountSource } from "../users/followCounts";
import { requireUserSession, verifiedSessionOf } from "../users/userHttp";

const ADDRESS = /^0x[0-9a-f]{40}$/;

/** 本 Worker 的加密预付配置；缺任何一项 = 通道未开（null）。 */
export function cryptoPrepayConfig(env: Env): CryptoPrepayConfig | null {
  const network = env.BILLING_CRYPTO_NETWORK;
  const payTo = env.BILLING_CRYPTO_PAY_TO?.toLowerCase();
  if ((network !== "mainnet" && network !== "testnet") || !payTo || !ADDRESS.test(payTo)) {
    return null;
  }
  return { network, payTo };
}

function prepayDeps(db: D1Database, now: () => string): CryptoPrepayDeps {
  return {
    store: createD1CryptoPrepayStore(db.withSession("first-primary")),
    now,
    newId: newUlid,
  };
}

function receiptWire(receipt: CryptoOrderReceipt) {
  return {
    orderId: receipt.orderId,
    priceId: receipt.priceId,
    network: receipt.network,
    asset: receipt.asset,
    expectedAmount: receipt.expectedAmount,
    payToAddress: receipt.payToAddress,
    status: receipt.status,
    createdAt: receipt.createdAt,
    expiresAt: receipt.expiresAt,
  };
}

function routeRuntime(c: Context<ServerEnv>) {
  const config = cryptoPrepayConfig(c.env);
  if (!c.env.BILLING_DB || !config)
    throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  const nowMs = c.get("nowMs");
  return { config, deps: prepayDeps(c.env.BILLING_DB, () => new Date(nowMs).toISOString()) };
}

export const cryptoOrderRoutes = new Hono<ServerEnv>();

const mount = { base: CRYPTO_ORDERS_PATH, before: requireUserSession() } as const;

mountEndpoint(
  cryptoOrderRoutes,
  placeCryptoOrderEndpoint,
  async (input, c) => {
    const { config, deps } = routeRuntime(c);
    const session = verifiedSessionOf(c);
    // 契约已按 ULID 形状校验；这里再过一次守卫拿到品牌类型。
    if (!isUlid(input.operationId)) throw new HTTPException(400, { message: "VALIDATION_ERROR" });
    try {
      const { receipt } = await placeCryptoOrder(deps, config, {
        userId: session.userId,
        walletAddress: session.walletAddress,
        priceId: input.priceId,
        operationId: input.operationId,
      });
      return receiptWire(receipt);
    } catch (error) {
      if (error instanceof CryptoOrderError) {
        // eslint-disable-next-line wallet-error-shape/no-raw-wallet-error-shape -- 计费域自己的封闭错误码，不是钱包错误
        const { code } = error;
        throw new HTTPException(code === "PRICE_NOT_FOUND" ? 404 : 409, { message: code });
      }
      throw error;
    }
  },
  mount,
);

mountEndpoint(
  cryptoOrderRoutes,
  getCryptoOrderEndpoint,
  async (input, c) => {
    const { deps } = routeRuntime(c);
    const session = verifiedSessionOf(c);
    const receipt = await deps.store.findOrder(session.userId, input.orderId);
    if (receipt === null) throw new HTTPException(404, { message: "ORDER_NOT_FOUND" });
    return receiptWire(receipt);
  },
  mount,
);

/**
 * cron 一轮：先入账（让刚到的钱先命中 pending 单），再翻过期、再清理。HL / D1 故障只记日志，下个周期重试。
 * 时间：入账判定按执行时刻（账本是实时的），不按计划时刻。
 */
export async function runCryptoPrepay(env: Env, fetcher: typeof fetch = fetch): Promise<void> {
  const config = cryptoPrepayConfig(env);
  const apiUrl = env.HYPERLIQUID_API_URL;
  if (!env.BILLING_DB || !env.USER_DB || !config || !apiUrl) return;
  const now = () => new Date().toISOString();
  const deps = prepayDeps(env.BILLING_DB, now);
  const users = createD1UserRepository(
    env.USER_DB.withSession("first-primary"),
    avatarUrlResolver(env),
    followCountSource(env),
  );
  const counts = await syncCryptoLedger(
    {
      ...deps,
      userIdForWallet: async (address) =>
        (await users.findUserByWalletAddress(address))?.userId ?? null,
      ledgerPage: (startTimeMs) =>
        fetchHlPaymentLedgerPage(apiUrl, config.payTo, startTimeMs, fetcher),
      pageLimit: HL_LEDGER_PAGE_LIMIT,
    },
    config,
  );
  const maintained = await maintainCryptoOrders(deps);
  console.log(JSON.stringify({ event: "crypto_prepay_cron", ...counts, ...maintained }));
}
