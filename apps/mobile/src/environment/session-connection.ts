import type {
  DeviceSigner,
  EnvironmentConnection,
  EnvironmentPost,
  EnvironmentReply,
  RecordsTunnel,
  SessionLease,
} from "./connection.ts";

// Environment connection with AccessSession: the session is issued in the (encrypted) response header by the environment, kept only in memory, and sent on every request.
// Transport decides how bytes travel (Relay E2E encrypted tunnel, test stub); this layer manages only the session.

export interface SessionTransportResponse {
  status: number;
  /** Session returned in the response header: string updates it, null clears it, undefined leaves it unchanged. */
  session: string | null | undefined;
  body: AsyncGenerator<Uint8Array, void, undefined>;
  close(): void;
}

export interface SessionTransport {
  request(
    path: string,
    body: object,
    session: string | null,
    signal: AbortSignal,
    beforeSend?: () => void,
  ): Promise<SessionTransportResponse>;
  openRecords?(proof: string, session: string | null, signal: AbortSignal): Promise<RecordsTunnel>;
}

export interface SessionConnectionOptions {
  id: string;
  transport: SessionTransport;
  device(): Promise<DeviceSigner | undefined>;
  /** Establish an AccessSession via this connection's post (`/api/connect` or grant redemption). */
  join(post: EnvironmentPost, signal: AbortSignal): Promise<void>;
}

/** Await a shared promise, rejecting early if the caller's signal aborts (without affecting other waiters). */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const leave = () => reject(signal.reason);
    signal.addEventListener("abort", leave, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", leave));
  });
}

/** An in-flight join: aborted only once all waiters have aborted. */
interface JoinFlight {
  promise: Promise<void>;
  controller: AbortController;
  waiters: number;
}

/**
 * On cold start, the Inbox stream, terminal directory, and terminal data channel each discover the missing session and join (SIGO-294).
 * Since challenges bind to the issuing session: proof-bearing requests pin their session via `lease()`, and joins coalesce into one while skipping re-join if the rejected request's session has already been replaced.
 */
export function sessionConnection(options: SessionConnectionOptions): EnvironmentConnection {
  const { transport } = options;
  let session: string | null = null;
  let joining: JoinFlight | undefined;
  /** Session pinned to each lease (used by `join`'s `stale` check to detect if the session has already rotated). */
  const leased = new WeakMap<SessionLease, string | null>();

  function postWith(current: () => string | null): EnvironmentConnection["post"] {
    return async (path, body, signal, beforeSend) => {
      const response = await transport.request(path, body, current(), signal, beforeSend);
      if (response.session !== undefined) session = response.session;
      return {
        status: response.status,
        chunks: () => response.body,
        discard: async () => response.close(),
      } satisfies EnvironmentReply;
    };
  }

  function recordsWith(current: () => string | null) {
    if (!transport.openRecords) return undefined;
    return (proof: string, signal: AbortSignal) =>
      transport.openRecords?.(proof, current(), signal) ??
      Promise.reject(new Error("Records tunnel is not supported."));
  }

  const post = postWith(() => session);

  function lease(): SessionLease {
    const fixed = session;
    const openRecords = recordsWith(() => fixed);
    const result: SessionLease = {
      post: postWith(() => fixed),
      ...(openRecords && { openRecords }),
    };
    leased.set(result, fixed);
    return result;
  }

  function startJoin() {
    const controller = new AbortController();
    const flight: JoinFlight = {
      controller,
      waiters: 0,
      promise: options.join(post, controller.signal),
    };
    const settle = () => {
      if (joining === flight) joining = undefined;
    };
    flight.promise.then(settle, settle);
    return flight;
  }

  async function join(signal: AbortSignal, stale?: SessionLease) {
    if (stale && leased.has(stale) && leased.get(stale) !== session) return;
    joining ??= startJoin();
    const flight = joining;
    flight.waiters += 1;
    try {
      await abortable(flight.promise, signal);
    } finally {
      flight.waiters -= 1;
      if (flight.waiters === 0 && signal.aborted) flight.controller.abort();
    }
  }

  const openRecords = recordsWith(() => session);
  return {
    id: options.id,
    post,
    ...(openRecords && { openRecords }),
    device: () => options.device(),
    lease,
    join,
  };
}
