import { SERVICE_METADATA_PATH, serviceMetadataSchema } from "@sigo/accounts/contract";
import { z } from "zod";

import { serviceKeySchema, type ServiceKey } from "../domain/bootstrap-grant.ts";

// Signing public keys of the linked service: fetched from the JWKS URL given by `/.well-known/sigo` and cached.
// Re-fetches when an unknown kid is seen (key rotation), at most once per REFRESH_INTERVAL_MS per service.

const TIMEOUT_MS = 10_000;
const REFRESH_INTERVAL_MS = 30_000;
const MAX_KEYS = 32;

const jwksSchema = z.object({ keys: z.array(z.looseObject({})).max(MAX_KEYS) });

/** Failed to fetch the service's JWKS (network error, service error, or invalid metadata). */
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
  // Trust signing keys only from the linked service's own origin; metadata cannot delegate verification elsewhere.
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

  /** Finds the service signing key by kid; returns undefined if absent, or throws ServiceKeysUnavailable if JWKS is unreachable. */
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
