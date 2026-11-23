import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

import type { ServerEnv } from "../../bindings";

export interface PredictionPublicReadCachePolicy {
  readonly maxAgeSeconds: number;
  readonly swrSeconds: number;
}

/** 上游 Gamma 挂了 = 502（我们是代理方，不是调用方的错）。502 不带 `public` ⇒ `edgeCache` 不收。 */
export function predictionUpstreamUnavailable(): HTTPException {
  return new HTTPException(502, { message: "upstream unavailable" });
}

/**
 * 执行一条 Prediction 公共读：成功结果带边缘共享缓存头（交给契约门出口按 response schema 自检并序列化），
 * 任何上游失败都抛不可缓存的 502。
 *
 * 参数白名单、时钟与 TTL 选择留在 route handler；本 seam 只隐藏全部公共读都必须一致的执行协议。
 *
 * **不写 `s-maxage`**（ADR-0084 D5）：它与 `max-age` 一直是同一个值，只会冗余覆盖同值；
 * `stale-while-revalidate` 仍作用在新鲜期到期之后。
 */
export async function executePredictionPublicRead<T>(
  c: Context<ServerEnv>,
  load: () => Promise<T>,
  policy: PredictionPublicReadCachePolicy,
): Promise<T> {
  let value: T;
  try {
    value = await load();
  } catch {
    throw predictionUpstreamUnavailable();
  }
  c.header(
    "cache-control",
    `public, max-age=${policy.maxAgeSeconds}, stale-while-revalidate=${policy.swrSeconds}`,
  );
  return value;
}
