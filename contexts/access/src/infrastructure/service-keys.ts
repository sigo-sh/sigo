import { SERVICE_METADATA_PATH, serviceMetadataSchema } from "@herdbeat/accounts/contract";
import { z } from "zod";

import { serviceKeySchema, type ServiceKey } from "../domain/bootstrap-grant.ts";

// 所链接服务的签名公钥：按 `/.well-known/herdbeat` 给的 JWKS 地址读取并缓存。
// 遇到未知 kid（服务轮换了签名钥）时重新读取，同一服务两次读取至少间隔 REFRESH_INTERVAL_MS。

const TIMEOUT_MS = 10_000;
const REFRESH_INTERVAL_MS = 30_000;
const MAX_KEYS = 32;

const jwksSchema = z.object({ keys: z.array(z.looseObject({})).max(MAX_KEYS) });

/** 取不到服务的 JWKS（断网、服务异常、元数据不合法）。 */
export class ServiceKeysUnavailable extends Error {
  override name = "ServiceKeysUnavailable";
}

async function getJson(url: URL, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { redirect: "error", signal });
  if (!response.ok) throw new ServiceKeysUnavailable(`${url.pathname} ${response.status}`);
  return response.json();
}

async function fetchKeys(service: string, signal: AbortSignal): Promise<ServiceKey[]> {
  const metadata = serviceMetadataSchema.safeParse(
    await getJson(new URL(SERVICE_METADATA_PATH, service), signal),
  );
  if (!metadata.success) throw new ServiceKeysUnavailable("Invalid service metadata.");
  const jwks = new URL(metadata.data.jwks);
  // 签名钥只信所链接服务自己的 origin，元数据不能把验签转给别处。
  if (jwks.origin !== new URL(service).origin)
    throw new ServiceKeysUnavailable("JWKS must be served by the linked service.");
  const parsed = jwksSchema.safeParse(await getJson(jwks, signal));
  if (!parsed.success) throw new ServiceKeysUnavailable("Invalid JWKS.");
  return parsed.data.keys.flatMap((key) => {
    const ed25519 = serviceKeySchema.safeParse(key);
    return ed25519.success ? [ed25519.data] : [];
  });
}

export class ServiceKeys {
  readonly #cache = new Map<string, { keys: ServiceKey[]; fetchedAt: number }>();

  /** 按 kid 找服务签名公钥；服务里没有这把钥时返回 undefined，取不到 JWKS 时抛 ServiceKeysUnavailable。 */
  async find(service: string, kid: string, signal?: AbortSignal): Promise<ServiceKey | undefined> {
    const cached = this.#cache.get(service);
    const hit = cached?.keys.find((key) => key.kid === kid);
    if (hit) return hit;
    if (cached && Date.now() - cached.fetchedAt < REFRESH_INTERVAL_MS) return undefined;
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    let keys: ServiceKey[];
    try {
      keys = await fetchKeys(service, signal ? AbortSignal.any([signal, timeout]) : timeout);
    } catch (error) {
      if (error instanceof ServiceKeysUnavailable) throw error;
      throw new ServiceKeysUnavailable("Service unreachable.", { cause: error });
    }
    this.#cache.set(service, { keys, fetchedAt: Date.now() });
    return keys.find((key) => key.kid === kid);
  }
}
