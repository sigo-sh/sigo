import { TERMINAL_RECORDS_PATH } from "@sigo/terminals/contract";
import { MessageChannelMain, type MessagePortMain, type Session, type WebContents } from "electron";

import type { OwnerSession } from "./companion-client.ts";
import { recordsHandshakeHeaders } from "./records-handshake.ts";

// Terminal data channel wiring (ADR-0028, SIGO-289): the main process only connects the page's
// data channel worker to this computer's sole Companion (ADR-0014); terminal bytes do not pass
// through the main process.
//
// - Managed Companion: create a MessagePort pair; hand one end with the window's Local owner
//   session cookie to managed Companion, and pass the other via preload to the page (for the worker).
// - Unmanaged (CLI-started Companion or dev mode): tell the page Companion's loopback WebSocket URL
//   so the worker connects directly just like a browser; the Local owner cookie is kept from the
//   page and injected here during the handshake (see `records-handshake.ts`).

export const terminalRecordsChannels = {
  /** Renderer -> main process: request a data channel (when worker opens or reconnects). */
  connect: "terminal-records-connect",
  /** Main process -> preload: return a data channel with a `port`, `websocket` URL, or `unavailable`. */
  link: "terminal-records-link",
} as const;

export type RecordLinkOffer =
  | { kind: "port" }
  | { kind: "websocket"; url: string }
  | { kind: "unavailable" };

/** The single workbench window served by this protocol and its Local owner session. */
export interface RecordsWindow {
  readonly contents: WebContents;
  readonly owner: OwnerSession;
  readonly lifetime: AbortSignal;
}

export interface TerminalRecordsOptions {
  /** Hand the port to managed Companion; returns false when not managed. */
  openHosted(port: MessagePortMain, cookie: string): boolean;
  /** Current workbench window, or undefined if none. */
  window(): RecordsWindow | undefined;
}

/** URL filter for loopback handshakes: inspect WebSockets to 127.0.0.1; `recordsHandshakeHeaders` validates each request. */
const LOOPBACK_SOCKETS = ["ws://127.0.0.1:*/*"];
/** Maximum wait for the Local owner session (Companion serving + cookie exchange). */
const OWNER_TIMEOUT_MS = 20_000;

export class TerminalRecords {
  readonly #options: TerminalRecordsOptions;

  constructor(options: TerminalRecordsOptions) {
    this.#options = options;
  }

  /** Loopback handshake in the workbench session: inject cookie for requests from the current window to the current Companion data channel; cancel all others. */
  install(session: Session): void {
    session.webRequest.onBeforeSendHeaders({ urls: LOOPBACK_SOCKETS }, (details, callback) => {
      const current = this.#options.window();
      if (!current || current.lifetime.aborted || details.webContentsId !== current.contents.id) {
        callback({ cancel: true });
        return;
      }
      const signal = AbortSignal.any([current.lifetime, AbortSignal.timeout(OWNER_TIMEOUT_MS)]);
      current.owner.owner(signal).then(
        (owner) => {
          const requestHeaders = recordsHandshakeHeaders(details, owner);
          callback(requestHeaders ? { requestHeaders } : { cancel: true });
        },
        () => callback({ cancel: true }),
      );
    });
  }

  /** Reply to the window with a data channel (port or loopback URL); delivered to the page via preload. */
  async connect(current: RecordsWindow): Promise<void> {
    const deliver = (offer: RecordLinkOffer, ports: MessagePortMain[] = []) => {
      if (!current.contents.isDestroyed())
        current.contents.postMessage(terminalRecordsChannels.link, offer, ports);
    };
    let owner: Awaited<ReturnType<OwnerSession["owner"]>>;
    try {
      owner = await current.owner.owner(
        AbortSignal.any([current.lifetime, AbortSignal.timeout(OWNER_TIMEOUT_MS)]),
      );
    } catch (error: unknown) {
      if (!current.lifetime.aborted) console.error(error);
      deliver({ kind: "unavailable" });
      return;
    }
    const { port1, port2 } = new MessageChannelMain();
    if (this.#options.openHosted(port1, owner.cookie)) {
      deliver({ kind: "port" }, [port2]);
      return;
    }
    port1.close();
    port2.close();
    const url = new URL(TERMINAL_RECORDS_PATH, owner.origin);
    url.protocol = "ws:";
    deliver({ kind: "websocket", url: url.href });
  }
}
