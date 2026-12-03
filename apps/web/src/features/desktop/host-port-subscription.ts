import {
  subscribeTerminal,
  type TerminalHostClientPort,
  type TerminalSubscription,
  type TerminalSubscriptionHandlers,
  type TerminalSubscriptionOptions,
} from "@sigo/terminal-host/client";

// 跨 Host 端口的订阅（P5、ADR-0017）：桌面 Host 进程退出后主进程重启它并补发一条新端口。订阅方不该知道
// 换过端口：这里把「当前端口」和「这一窗格的订阅」分开，换端口时旧端口作废，在新端口上重新订阅（Host 先推
// 整屏快照，画面恢复），再把窗格自己的查看状态（暂停、格子像素）补回去。
// 接管通道跟着旧端口断（报 lost，下次输入重新接管）；旧端口上没拿到结果的输入报没发出，不让界面以为已送达。

/** 端口来源：当前端口，以及换端口时的通知；远程 Host 通道没有后续端口，`watch` 返回空取消。 */
export interface HostPortSource {
  readonly port: TerminalHostClientPort;
  watch(listener: (port: TerminalHostClientPort) => void): () => void;
}

/**
 * 在端口来源上订阅一个终端，跟随换端口。返回的订阅与 {@link TerminalSubscription} 同形：调用它取消，
 * 方法与它一样转发到当前端口上的订阅。换端口时：旧端口上的回调全部失效；接管报 `lost`；没有结果的输入报
 * `unsent`；新订阅按旧状态补 `pause` / `cell`，别的查看请求（回看、接管）由调用方按需重发。
 */
export function subscribeAcrossHostPorts(
  source: HostPortSource,
  terminal: { readonly coreId: string; readonly address: string },
  handlers: TerminalSubscriptionHandlers,
  { schedule, portReplaced }: TerminalSubscriptionOptions & { portReplaced?: () => void } = {},
): TerminalSubscription {
  let open = true;
  /** 每次换端口加一：旧端口上迟到的消息按代次丢掉。 */
  let generation = 0;
  let paused = false;
  let cell: { readonly width: number; readonly height: number } | undefined;
  /** 调用方看到的输入序号 → 当前端口上的序号（还没报回结果的）。 */
  let portRequests = new Map<number, number>();
  let nextSeq = 0;
  let current: TerminalSubscription | undefined;

  const detach = source.watch((port) => {
    if (!open) return;
    replace(port);
  });

  function unsubscribeCurrent() {
    const subscription = current;
    current = undefined;
    if (!subscription) return;
    try {
      subscription();
    } catch {
      // 旧端口已经关了：退订发不出去，它上面的监听也不用再管。
    }
  }

  function replace(port: TerminalHostClientPort) {
    generation++;
    unsubscribeCurrent();
    // 旧端口上的输入结果未知：先交由 portReplaced（触发 HostInput.onDisconnect 报 unknown），
    // 再对未处理回调补充 unknown/unsent，确保不自动重放。
    const inflight = [...portRequests.values()];
    portRequests = new Map();
    portReplaced?.();
    for (const callerSeq of inflight) {
      if (handlers.unknown) handlers.unknown(callerSeq);
      else handlers.unsent?.(callerSeq);
    }
    handlers.control?.("lost");
    attach(port);
  }

  function attach(port: TerminalHostClientPort) {
    const gen = generation;
    const requests = new Map<number, number>();
    portRequests = requests;
    const subscription: TerminalSubscription = subscribeTerminal(
      port,
      terminal,
      {
        frame(frame, bytes, buffer, searchChanged) {
          if (gen === generation && open) handlers.frame(frame, bytes, buffer, searchChanged);
        },
        modeSnapshotExpected(resumeId) {
          if (gen === generation && open) handlers.modeSnapshotExpected?.(resumeId);
        },
        ...(handlers.history && {
          history: (frame, bytes) => {
            if (gen === generation && open) handlers.history?.(frame, bytes);
          },
        }),
        ...(handlers.extra && {
          extra: (frame, bytes) => {
            if (gen === generation && open) handlers.extra?.(frame, bytes);
          },
        }),
        end(reason) {
          if (gen !== generation) return;
          open = false;
          detach();
          current = undefined;
          handlers.end(reason);
        },
        control(state) {
          if (gen === generation && open) handlers.control?.(state);
        },
        written(seq, at, requestId) {
          if (gen !== generation || !open) return;
          const callerSeq = requests.get(seq);
          if (callerSeq === undefined) return;
          requests.delete(seq);
          if (requestId === undefined) handlers.written?.(callerSeq, at);
          else handlers.written?.(callerSeq, at, requestId);
        },
        screenTake(requestId, result) {
          if (gen === generation && open) handlers.screenTake?.(requestId, result);
        },
        unknown(seq, requestId) {
          if (gen !== generation || !open) return;
          const callerSeq = requests.get(seq);
          if (callerSeq === undefined) return;
          requests.delete(seq);
          handlers.unknown?.(callerSeq, requestId);
        },
        unsent(seq, requestId) {
          if (gen !== generation || !open) return;
          const callerSeq = requests.get(seq);
          if (callerSeq === undefined) return;
          requests.delete(seq);
          if (requestId === undefined) handlers.unsent?.(callerSeq);
          else handlers.unsent?.(callerSeq, requestId);
        },
        searchReady() {
          if (gen === generation && open) handlers.searchReady?.();
        },
      },
      { ...(schedule && { schedule }) },
    );
    current = subscription;
    // 窗格的查看状态跟着换到新 Host：先暂停，再报格子像素。
    if (paused) subscription.pause();
    if (cell) subscription.cell(cell.width, cell.height);
  }

  /** 记一段经端口写出的输入，返回调用方看到的序号。 */
  function sequenced(write: (subscription: TerminalSubscription) => number): number {
    const callerSeq = nextSeq;
    nextSeq = (nextSeq + 1) >>> 0;
    const subscription = current;
    if (!subscription || !open) {
      queueMicrotask(() => handlers.unsent?.(callerSeq));
      return callerSeq;
    }
    const portSeq = write(subscription);
    portRequests.set(portSeq, callerSeq);
    return callerSeq;
  }

  function forward(action: (subscription: TerminalSubscription) => void) {
    if (!open || !current) return;
    action(current);
  }

  attach(source.port);

  const cancel = () => {
    if (!open) return;
    open = false;
    generation++;
    detach();
    for (const callerSeq of portRequests.values()) handlers.unsent?.(callerSeq);
    portRequests = new Map();
    unsubscribeCurrent();
  };

  return Object.assign(cancel, {
    pause() {
      paused = true;
      forward((subscription) => subscription.pause());
    },
    resume() {
      paused = false;
      forward((subscription) => subscription.resume());
    },
    requestHistory(first: number, count: number) {
      forward((subscription) => subscription.requestHistory(first, count));
    },
    take(...args: Parameters<TerminalSubscription["take"]>) {
      return open ? current?.take(...args) : undefined;
    },
    input: (bytes: Uint8Array) => sequenced((subscription) => subscription.input(bytes)),
    guardedPaste(bytes: Uint8Array, bracketed: boolean) {
      const portSeq = current?.guardedPaste?.(bytes, bracketed);
      if (portSeq === undefined) return;
      const callerSeq = nextSeq;
      nextSeq = (nextSeq + 1) >>> 0;
      portRequests.set(portSeq, callerSeq);
      return callerSeq;
    },
    key: (event: Parameters<TerminalSubscription["key"]>[0]) =>
      sequenced((subscription) => subscription.key(event)),
    legacyEditingSupported: () => open && (current?.legacyEditingSupported?.() ?? false),
    attachmentProof: () => (open ? current?.attachmentProof?.() : undefined),
    isDirect: () => open && (current?.isDirect?.() ?? false),
    mouse: (event: Parameters<TerminalSubscription["mouse"]>[0]) =>
      sequenced((subscription) => subscription.mouse(event)),
    resize(grid: { readonly cols: number; readonly rows: number }) {
      forward((subscription) => subscription.resize(grid));
    },
    focus(focused: boolean) {
      forward((subscription) => subscription.focus(focused));
    },
    release() {
      forward((subscription) => subscription.release());
    },
    select(event: Parameters<TerminalSubscription["select"]>[0]) {
      return current && open ? current.select(event) : Promise.resolve(null);
    },
    searchAvailable() {
      return open && (current?.searchAvailable?.() ?? false);
    },
    search(...args: Parameters<TerminalSubscription["search"]>) {
      return current && open ? current.search(...args) : Promise.resolve(null);
    },
    cell(width: number, height: number) {
      const rounded = { width: Math.round(width), height: Math.round(height) };
      if (rounded.width < 1 || rounded.height < 1) return;
      cell = rounded;
      forward((subscription) => subscription.cell(width, height));
    },
  });
}
