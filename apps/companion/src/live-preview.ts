import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import { isLoopbackPreviewUrl } from "@sigo/bots/contract";

const DEFAULT_GRANT_TTL_MS = 60_000;
const DEFAULT_SESSION_TTL_MS = 15 * 60_000;
const PROXY_TIMEOUT_MS = 15_000;
const SESSION_ID_PATTERN = /^[a-f0-9]{24}$/;

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "set-cookie",
]);

interface PreviewGrantRecord {
  readonly proofId: string;
  readonly botId: string;
  readonly title: string;
  readonly targetOrigin: string;
  readonly initialPath: string;
  readonly actorId: string;
  readonly expiresAt: number;
}

interface PreviewSessionRecord {
  readonly id: string;
  readonly secretDigest: Buffer;
  readonly targetOrigin: string;
  readonly expiresAt: number;
}

export interface IssuePreviewGrantInput {
  readonly proofId: string;
  readonly botId: string;
  readonly title: string;
  readonly targetUrl: string;
  readonly actorId: string;
}

export interface IssuedPreviewGrant {
  readonly grantToken: string;
  readonly redeemPath: string;
  readonly expiresAt: number;
}

export interface LivePreviewBrokerOptions {
  readonly now?: () => number;
  readonly grantTtlMs?: number;
  readonly sessionTtlMs?: number;
  /** Optional wake hook for hibernated cloud/local preview environments. */
  readonly onWake?: (input: {
    readonly botId: string;
    readonly proofId: string;
  }) => Promise<boolean>;
}

/**
 * Authenticated Live Preview broker for Companion (SIGO-373, Decision 0050):
 * - Issues short-lived single-use grants to authenticated Local owner / Trusted device callers.
 * - Exchanges a one-time grant at `GET /preview/redeem?grant=...` for a scoped `HttpOnly` cookie.
 * - Reverse-proxies `/preview/app/<sessionId>/*` strictly to validated loopback preview targets.
 * - Never exposes unauthenticated public preview URLs.
 */
export interface LivePreviewBroker {
  issueGrant(input: IssuePreviewGrantInput): IssuedPreviewGrant | undefined;
  wake(input: { readonly botId: string; readonly proofId: string }): Promise<boolean>;
  handleHttp(request: IncomingMessage, response: ServerResponse): Promise<void>;
  close(): void;
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return part.slice(idx + 1).trim();
    }
  }
  return undefined;
}

function sendJsonError(response: ServerResponse, status: number, error: string): void {
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  response.end(JSON.stringify({ error }));
}

export function createLivePreviewBroker(options: LivePreviewBrokerOptions = {}): LivePreviewBroker {
  const clock = options.now ?? (() => Date.now());
  const grantTtlMs = options.grantTtlMs ?? DEFAULT_GRANT_TTL_MS;
  const sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;

  const grants = new Map<string, PreviewGrantRecord>();
  const sessions = new Map<string, PreviewSessionRecord>();

  function pruneExpired(now: number): void {
    for (const [key, record] of grants) {
      if (record.expiresAt <= now) grants.delete(key);
    }
    for (const [key, record] of sessions) {
      if (record.expiresAt <= now) sessions.delete(key);
    }
  }

  function issueGrant(input: IssuePreviewGrantInput): IssuedPreviewGrant | undefined {
    if (!isLoopbackPreviewUrl(input.targetUrl)) return undefined;
    const parsed = URL.parse(input.targetUrl);
    if (!parsed) return undefined;

    const now = clock();
    pruneExpired(now);

    const grantToken = randomBytes(32).toString("base64url");
    const digestKey = sha256(grantToken).toString("hex");
    const expiresAt = now + grantTtlMs;
    const initialPath = `${parsed.pathname || "/"}${parsed.search}`;

    grants.set(digestKey, {
      proofId: input.proofId,
      botId: input.botId,
      title: input.title,
      targetOrigin: parsed.origin,
      initialPath,
      actorId: input.actorId,
      expiresAt,
    });

    return {
      grantToken,
      redeemPath: `/preview/redeem?grant=${encodeURIComponent(grantToken)}`,
      expiresAt,
    };
  }

  async function wake(input: {
    readonly botId: string;
    readonly proofId: string;
  }): Promise<boolean> {
    if (!options.onWake) return true;
    return options.onWake(input);
  }

  function handleRedeem(url: URL, response: ServerResponse): void {
    const grantToken = url.searchParams.get("grant");
    if (!grantToken || grantToken.length < 16 || grantToken.length > 512) {
      return sendJsonError(response, 403, "preview_grant_invalid");
    }

    const now = clock();
    pruneExpired(now);
    const digestKey = sha256(grantToken).toString("hex");
    const record = grants.get(digestKey);
    // Single-use: remove immediately before validating TTL to prevent replay races.
    grants.delete(digestKey);
    if (!record || record.expiresAt <= now) {
      return sendJsonError(response, 403, "preview_grant_invalid");
    }

    const sessionId = randomBytes(12).toString("hex");
    const secret = randomBytes(32).toString("base64url");
    const expiresAt = now + sessionTtlMs;
    sessions.set(sessionId, {
      id: sessionId,
      secretDigest: sha256(secret),
      targetOrigin: record.targetOrigin,
      expiresAt,
    });

    const maxAgeSec = Math.max(1, Math.floor(sessionTtlMs / 1000));
    const normalizedInitial = record.initialPath.startsWith("/")
      ? record.initialPath
      : `/${record.initialPath}`;
    const redirectTarget = `/preview/app/${sessionId}${normalizedInitial}`;

    response.writeHead(302, {
      Location: redirectTarget,
      "Set-Cookie": `sigo_preview_${sessionId}=${secret}; HttpOnly; SameSite=Lax; Path=/preview/app/${sessionId}/; Max-Age=${maxAgeSec}`,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    });
    response.end();
  }

  async function handleProxy(
    request: IncomingMessage,
    url: URL,
    response: ServerResponse,
  ): Promise<void> {
    const prefix = "/preview/app/";
    const rest = url.pathname.slice(prefix.length);
    const slashIdx = rest.indexOf("/");
    const sessionId = slashIdx >= 0 ? rest.slice(0, slashIdx) : rest;
    const upstreamPath = slashIdx >= 0 ? rest.slice(slashIdx) : "/";

    if (!SESSION_ID_PATTERN.test(sessionId)) {
      return sendJsonError(response, 401, "preview_auth_required");
    }

    const now = clock();
    pruneExpired(now);
    const session = sessions.get(sessionId);
    if (!session || session.expiresAt <= now) {
      sessions.delete(sessionId);
      return sendJsonError(response, 401, "preview_auth_required");
    }

    const cookieVal = readCookie(request.headers.cookie, `sigo_preview_${sessionId}`);
    if (!cookieVal) {
      return sendJsonError(response, 401, "preview_auth_required");
    }
    const candidateDigest = sha256(cookieVal);
    if (
      candidateDigest.length !== session.secretDigest.length ||
      !timingSafeEqual(candidateDigest, session.secretDigest)
    ) {
      return sendJsonError(response, 401, "preview_auth_required");
    }

    const method = request.method ?? "GET";
    if (method !== "GET" && method !== "HEAD") {
      response.setHeader("Allow", "GET, HEAD");
      return sendJsonError(response, 405, "method_not_allowed");
    }

    const upstreamUrl = `${session.targetOrigin}${upstreamPath}${url.search}`;
    try {
      const upstream = await fetch(upstreamUrl, {
        method,
        redirect: "manual",
        signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
        headers: {
          ...(typeof request.headers.accept === "string" && { accept: request.headers.accept }),
        },
      });
      const headers: Record<string, string> = {
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Sigo-Live-Preview": "authenticated",
      };
      upstream.headers.forEach((value, key) => {
        const lower = key.toLowerCase();
        if (HOP_BY_HOP_HEADERS.has(lower)) return;
        if (lower === "content-length" || lower === "content-encoding") return;
        headers[key] = value;
      });
      response.writeHead(upstream.status, headers);
      if (method === "HEAD") {
        response.end();
      } else {
        const body = Buffer.from(await upstream.arrayBuffer());
        response.end(body);
      }
    } catch {
      sendJsonError(response, 502, "preview_upstream_unreachable");
    }
  }

  async function handleHttp(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const rawUrl = request.url ?? "/";
    const url = new URL(rawUrl, "http://127.0.0.1");

    if (url.pathname === "/preview/redeem") {
      if (request.method !== "GET") {
        response.setHeader("Allow", "GET");
        return sendJsonError(response, 405, "method_not_allowed");
      }
      handleRedeem(url, response);
      return;
    }

    if (url.pathname.startsWith("/preview/app/")) {
      await handleProxy(request, url, response);
      return;
    }

    sendJsonError(response, 404, "not_found");
  }

  function close(): void {
    grants.clear();
    sessions.clear();
  }

  return {
    issueGrant,
    wake,
    handleHttp,
    close,
  };
}
