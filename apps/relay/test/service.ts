// Seam 1 fixture: runs the built Worker (apps/relay/dist) in Miniflare bound to a fresh D1 database with committed migrations applied.
// Config is loaded from wrangler.jsonc so tests and production share the same compatibility settings and bindings.
// Outbound requests (GitHub OAuth, etc.) go through the outbound fake so tests have no network dependency.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { Miniflare, type MiniflareOptions } from "miniflare";
import { unstable_getMiniflareWorkerOptions } from "wrangler";

import { applyMigrations } from "./d1.ts";

const workerScript = fileURLToPath(new URL("../dist/index.js", import.meta.url).href);
const wranglerConfig = fileURLToPath(new URL("../wrangler.jsonc", import.meta.url).href);

/** better-auth secret for the test service; test-only, used to encrypt signing keys in storage. */
export const TEST_AUTH_SECRET = "sigo-test-secret-0123456789abcdef";

/** Billing/admin secret for tests that explicitly exercise `PUT /v1/cloud/plan`. */
export const TEST_CLOUD_ADMIN_SECRET = "sigo-test-cloud-admin-secret-0123456789";

export interface ServiceOptions {
  /** Public origin of the Worker; Seam 1 uses a synthetic https origin, while browser tests pass the real listen address. */
  origin?: string;
  webOrigin?: string;
  /** Fixed listen port (needed for browser tests); omit to use dispatchFetch only. */
  port?: number;
  /** Intercept all Worker outbound requests, such as GitHub token and user endpoints. */
  outbound?: (request: Request) => Response | Promise<Response>;
  /** Add or override Worker bindings, e.g. to omit credentials for a sign-in provider. */
  bindings?: Record<string, string>;
  /** Persist D1 and DO state here; required to support `restart()` with data preserved. */
  persistRoot?: string;
}

export interface ServiceRequest {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** Client IP, sent in cf-connecting-ip as at Cloudflare's edge. */
  ip?: string;
}

export interface TestService {
  origin: URL;
  webOrigin: string;
  /** Send a request to the Worker with the specified client IP (cf-connecting-ip) without following redirects. */
  fetch(path: string, init?: ServiceRequest): Promise<Response>;
  d1(): ReturnType<Miniflare["getD1Database"]>;
  r2(): ReturnType<Miniflare["getR2Bucket"]>;
  readonly miniflare: Miniflare;
  /**
   * Simulate a Relay restart: stop workerd and restart on the same port and persisted data, dropping all WebSockets.
   * `whileDown` runs while stopped to assert behavior when Relay is offline.
   */
  restart(whileDown?: () => Promise<void>): Promise<void>;
  dispose(): Promise<void>;
}

/** Default OAuth app credentials; values are arbitrary, only required to be non-empty. */
export const TEST_PROVIDER_BINDINGS: Record<string, string> = {
  GITHUB_CLIENT_ID: "test-github-client",
  GITHUB_CLIENT_SECRET: "test-github-secret",
  GOOGLE_CLIENT_ID: "test-google-client",
  GOOGLE_CLIENT_SECRET: "test-google-secret",
};

/**
 * Miniflare options for the built Worker: bindings and compatibility settings come from wrangler.jsonc, script comes from dist.
 * List a single-file module explicitly to avoid Miniflare statically scanning dynamic variable imports inside better-auth
 * (only executed on the node:sqlite branch; Workers deployment is unaffected). Cross-network Playwright tests also use this to boot Relay.
 */
export function relayWorkerOptions() {
  const { workerOptions } = unstable_getMiniflareWorkerOptions(wranglerConfig);
  return {
    ...workerOptions,
    name: "sigo-relay",
    modules: [
      { type: "ESModule" as const, path: workerScript, contents: readFileSync(workerScript) },
    ],
  };
}

export async function startService(options: ServiceOptions = {}): Promise<TestService> {
  const origin = new URL(options.origin ?? "https://service.test");
  const webOrigin = options.webOrigin ?? "https://web.test";
  const config: MiniflareOptions = {
    ...relayWorkerOptions(),
    // Use fixed database and bucket names when persisting so restarts read back the same data.
    d1Databases: { DB: options.persistRoot ? "sigo" : randomUUID() },
    r2Buckets: { CLOUD_STORAGE: options.persistRoot ? "sigo-cloud" : randomUUID() },
    bindings: {
      SIGO_SERVICE_ORIGIN: origin.origin,
      SIGO_WEB_ORIGIN: webOrigin,
      BETTER_AUTH_SECRET: TEST_AUTH_SECRET,
      ...TEST_PROVIDER_BINDINGS,
      ...options.bindings,
    },
    ...(options.outbound && {
      outboundService: (request: Request) => options.outbound!(request),
    }),
    ...(options.port !== undefined && { host: "127.0.0.1", port: options.port }),
    ...(options.persistRoot && {
      d1Persist: `${options.persistRoot}/d1`,
      r2Persist: `${options.persistRoot}/r2`,
      durableObjectsPersist: `${options.persistRoot}/do`,
    }),
  };
  let miniflare = new Miniflare(config);
  await miniflare.ready;
  await applyMigrations(await miniflare.getD1Database("DB"));
  return {
    origin,
    webOrigin,
    async fetch(path, init = {}) {
      const { ip = "198.51.100.1", headers = {}, ...rest } = init;
      const response = await miniflare.dispatchFetch(new URL(path, origin).href, {
        ...rest,
        headers: { ...headers, "cf-connecting-ip": ip },
        redirect: "manual",
      });
      // Convert to Node's global Response so tests do not mix in Miniflare's undici types.
      const body = await response.arrayBuffer();
      return new Response(body.byteLength ? body : null, {
        status: response.status,
        headers: [...response.headers],
      });
    },
    d1: () => miniflare.getD1Database("DB"),
    r2: () => miniflare.getR2Bucket("CLOUD_STORAGE"),
    get miniflare() {
      return miniflare;
    },
    async restart(whileDown) {
      if (!options.persistRoot) throw new Error("restart() needs persistRoot.");
      await miniflare.dispose();
      await whileDown?.();
      miniflare = new Miniflare(config);
      await miniflare.ready;
    },
    dispose: () => miniflare.dispose(),
  };
}

/** Collect Set-Cookie headers and replay them as a Cookie request header like a browser. */
export class CookieJar {
  private cookies = new Map<string, string>();

  store(response: Response) {
    for (const line of response.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const index = pair.indexOf("=");
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      if (/max-age=0/i.test(line) || !value) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  header() {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }
}
