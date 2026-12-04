import { DESKTOP_WORKBENCH_HOST, DESKTOP_WORKBENCH_SCHEME } from "@sigo/accounts/contract";
import { TERMINAL_RECORDS_PATH } from "@sigo/terminals/contract";

// Request headers for the data channel loopback handshake (SIGO-289): when Companion is not managed
// by Desktop (started from CLI or in dev mode), the page's data channel worker connects directly to
// `/api/terminal/records` on Companion's local listener. The Local owner cookie stays in the main
// process and is never exposed to the page: the main process injects the cookie and the Origin
// recognized by Companion (same as when forwarding HTTP over loopback) in webRequest for this single
// handshake. Terminal bytes then flow over WebSocket directly to the worker without passing through
// the main process. Electron-free so unit tests call it directly.

const WORKBENCH_ORIGIN = `${DESKTOP_WORKBENCH_SCHEME}://${DESKTOP_WORKBENCH_HOST}`;

/** Current Local owner session cookie (`name=value`) for the window and the origin of its Companion. */
export interface RecordsOwner {
  cookie: string;
  origin: URL;
}

/**
 * Handshake from the workbench to the current Companion data channel: returns headers with cookie
 * and Origin injected; returns undefined for any other request so the caller cancels it.
 * Only accepts literal `ws://<companion-host:port>/api/terminal/records` without query or credentials.
 */
export function recordsHandshakeHeaders(
  request: { url: string; requestHeaders: Readonly<Record<string, string>> },
  owner: RecordsOwner,
): Record<string, string> | undefined {
  const url = URL.parse(request.url);
  if (
    !url ||
    url.protocol !== "ws:" ||
    url.host !== owner.origin.host ||
    url.pathname !== TERMINAL_RECORDS_PATH ||
    url.search ||
    url.username ||
    url.password
  )
    return undefined;
  const headers: Record<string, string> = {};
  let origin: string | undefined;
  for (const [name, value] of Object.entries(request.requestHeaders)) {
    const lower = name.toLowerCase();
    if (lower === "origin") origin = value;
    else if (lower !== "cookie") headers[name] = value;
  }
  if (origin !== WORKBENCH_ORIGIN) return undefined;
  return { ...headers, Origin: owner.origin.origin, Cookie: owner.cookie };
}
