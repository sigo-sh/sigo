import { importRoutineWebhookKeyRing, type RoutineWebhookKeyRing } from "@sigla/routines/server";

import type { Env } from "../bindings";

// Routine 入站 webhook 的部署期配置（SIGLA-2439，ADR-0305 §2 / §3）：
// - `WEBHOOK_PUBLIC_ORIGIN`（var）：hooks 主机名的对外 origin（testnet `https://hooks.testnet.sigla.pro` / mainnet `https://hooks.sigla.pro`；
//   本地由 `scripts/dev.mjs` 以 `--var` 给 `http://hooks.localhost:<port>`）。Worker 按 Host 分流、地址按它拼。没配 = 入口不存在、生成地址报不可用。
// - `ROUTINE_WEBHOOK_MAC_KEYS`（Worker secret）：MAC key 环 JSON（见 `routineWebhookSeal.ts`），独立于凭证 KEK。没录 / 坏形状 = 同上。
// 🔒 两者都不进日志；key 环按 secret 原文在 isolate 内缓存一份（secret 换了即重解析）。

let cached: {
  readonly secret: string;
  readonly ring: Promise<RoutineWebhookKeyRing | null>;
} | null = null;

export function routineWebhookKeyRing(env: Env): Promise<RoutineWebhookKeyRing | null> {
  const secret = env.ROUTINE_WEBHOOK_MAC_KEYS ?? "";
  if (cached === null || cached.secret !== secret) {
    cached = { secret, ring: importRoutineWebhookKeyRing(secret) };
  }
  return cached.ring;
}

/** 对外 origin（无尾斜杠）；没配 / 不是 http(s) origin → null。 */
export function webhookPublicOrigin(env: Env): string | null {
  const raw = env.WEBHOOK_PUBLIC_ORIGIN;
  if (raw === "") return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** 这个请求打的是 hooks 主机名吗（含端口比较，本地 `hooks.localhost:<port>`）。 */
export function isWebhookHost(env: Env, requestUrl: string): boolean {
  const origin = webhookPublicOrigin(env);
  return origin !== null && new URL(requestUrl).host === new URL(origin).host;
}
