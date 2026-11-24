export const RELAY_PROTOCOL = "herdbeat-v1";
export const MAX_TUNNELS = 64;
export const MAX_RELAY_REQUEST_BODY = 4096;
export { MAX_TUNNEL_FRAME, TUNNEL_TIMEOUT_MS } from "@herdbeat/relay-tunnel/limits";
export const TUNNEL_HEARTBEAT_MS = 10_000;
export const TUNNEL_IDLE_MS: number = 3 * TUNNEL_HEARTBEAT_MS;
export const responseFrame = {
  headers: 1,
  data: 2,
  end: 3,
  heartbeat: 4,
} as const;

export interface TunnelRequest {
  path: string;
  body: string;
  session: string | null;
}

export interface TunnelResponseHead {
  status: number;
  contentType: string;
  session?: string | null;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isRelayId(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

export function isAccountKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export function isEnvironmentKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{87}$/.test(value);
}

export function readRelayOrigin(value: string | null | undefined): URL | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (
      (url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1")) &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password
    ) {
      return url;
    }
  } catch {
    return;
  }
}

export function relaySocketUrl(origin: URL, path: string): URL {
  const url = new URL(path, origin);
  url.protocol = origin.protocol === "https:" ? "wss:" : "ws:";
  return url;
}

export function relayEnvironmentPath(id: string) {
  return `/v1/environments/${id}`;
}
