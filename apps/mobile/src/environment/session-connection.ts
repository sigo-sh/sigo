import type {
  DeviceSigner,
  EnvironmentConnection,
  EnvironmentPost,
  EnvironmentReply,
  RecordsTunnel,
  SessionLease,
} from "./connection.ts";

// 带 AccessSession 的环境连接：会话由环境在（加密）响应头里下发，只留在内存，每个请求带上当前会话。
// 字节怎么走（经中继的端到端加密隧道、测试替身）由传输决定，这里只管会话。

export interface SessionTransportResponse {
  status: number;
  /** 响应头里下发的会话：字符串换新，null 清除，undefined 不变。 */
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
  /** 用这条连接的 post 建立 AccessSession（`/api/connect` 或 grant 兑换）。 */
  join(post: EnvironmentPost, signal: AbortSignal): Promise<void>;
}

/** 等一个共享的承诺，自己的 signal 中止时先行离开（不影响别的等待者）。 */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const leave = () => reject(signal.reason);
    signal.addEventListener("abort", leave, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", leave));
  });
}

/** 进行中的一次接入：等待者都中止后才中止它。 */
interface JoinFlight {
  promise: Promise<void>;
  controller: AbortController;
  waiters: number;
}

/**
 * 冷启动时 Inbox 流、终端目录与终端数据通道会各自发现没有会话并接入（SIGO-294）。挑战绑定签发时的会话，
 * 所以：带证明的请求经 `lease()` 固定会话；接入合并成一次，被拒请求所用的会话已被别处换掉时不再接入。
 */
export function sessionConnection(options: SessionConnectionOptions): EnvironmentConnection {
  const { transport } = options;
  let session: string | null = null;
  let joining: JoinFlight | undefined;
  /** 每个租约固定的会话（`join` 的 `stale` 据此判断会话是否已换过）。 */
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
