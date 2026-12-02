import { setTimeout as delay } from "node:timers/promises";

import {
  CoreIdentityChangedError,
  type CoreSession,
  type DocInvalidatedEvent,
} from "@sigo/environment/server";
import { paneTerminals, type LayoutSnapshot } from "@sigo/layout/contract";
import { readLayout, watchLayout } from "@sigo/layout/server";

// 每个 core 一条布局推送（SIGO-196 / SIGO-261）：
// - 挂载共享 `EnvironmentProjection.onDocInvalidated` 后，所有窗口/标签页与 Inbox 复用唯一共享事件源，
//   不再另开独立的 `watchCoreDocument` 订阅连接。
// - 重连与 `missed` 时由共享事件源触发重新核对，本机与机器目标布局均可立即收敛。
// - 最后一个消费方离开时中止上游并删掉这份 feed。

const LAYOUT_DOCUMENT = "herdr-app";
const RETRY_MIN_MS = 250;
const RETRY_MAX_MS = 5_000;
const MACHINE_POLL_MS = 5_000;

export interface SharedDocInvalidationSource {
  onDocInvalidated(listener: (event: DocInvalidatedEvent) => void): () => void;
}

export interface CoreSessionLookup {
  find(coreId: string, signal: AbortSignal): Promise<CoreSession | undefined>;
}

interface Feed {
  coreId: string;
  controller: AbortController;
  latest: LayoutSnapshot;
  waiters: Set<() => void>;
  done: boolean;
  subscribers: number;
}

export interface LayoutSubscription {
  snapshots: AsyncGenerator<LayoutSnapshot>;
  /** 放掉这个消费方；可重复调用，最后一个离开时一并关闭上游监听。 */
  close(): void;
}

function wake(feed: Feed) {
  for (const waiter of feed.waiters) waiter();
}

function waitFor(feed: Feed, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      feed.waiters.delete(done);
      signal.removeEventListener("abort", done);
      resolve();
    };
    feed.waiters.add(done);
    signal.addEventListener("abort", done, { once: true });
  });
}

function placed({ value }: LayoutSnapshot): ReadonlySet<string> {
  return new Set(value?.spaces.flatMap(paneTerminals));
}

/**
 * 布局推送的共享 hub：按 coreId 合并订阅。`subscribe` 先读一次当前文档（core 不在时直接抛错，
 * 由接口回 404/503），再挂到共享 feed 上；每个订阅从最新快照开始，落后时只拿最新一份。
 */
export class LayoutWatchHub {
  readonly #feeds = new Map<string, Feed>();
  readonly #sharedEvents: SharedDocInvalidationSource | undefined;
  readonly #coreSessions: CoreSessionLookup | undefined;

  constructor(sharedEvents?: SharedDocInvalidationSource, coreSessions?: CoreSessionLookup) {
    this.#sharedEvents = sharedEvents;
    this.#coreSessions = coreSessions;
  }

  /** 是否支持为该 core 提供 HTTP 布局推送（本机 core 挂共享事件源；机器目标回 501 避免占满浏览器 HTTP/1.1 连接池）。 */
  canWatch(core: CoreSession, signal: AbortSignal): boolean {
    if (this.#sharedEvents) return !core.machine;
    const documents = core.documents(signal);
    return typeof Reflect.get(documents, "watch") === "function";
  }

  /** 同进程写布局成功后同步最新快照到已有订阅，避免重复补读并让机器目标多端实时互通。 */
  notify(coreId: string, snapshot: LayoutSnapshot): void {
    const feed = this.#feeds.get(coreId);
    if (!feed || feed.done) return;
    if (snapshot.version > feed.latest.version) {
      feed.latest = snapshot;
      wake(feed);
    }
  }

  async subscribe(core: CoreSession, signal: AbortSignal): Promise<LayoutSubscription> {
    let feed = this.#feeds.get(core.coreId);
    if (!feed || feed.done) {
      // 首次读文档失败时不要留下 feed：接口按 layout_unavailable 回复，下一次请求重新试。
      const latest = await readLayout(core.documents(signal));
      // 两个请求同时到达时只留先建好的那份。
      const shared = this.#feeds.get(core.coreId);
      feed = shared && !shared.done ? shared : this.#create(core, latest);
    }
    const shared = feed;
    shared.subscribers += 1;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      shared.subscribers -= 1;
      if (shared.subscribers > 0) return;
      if (this.#feeds.get(shared.coreId) === shared) this.#feeds.delete(shared.coreId);
      shared.done = true;
      shared.controller.abort();
      wake(shared);
    };
    async function* snapshots(this: void): AsyncGenerator<LayoutSnapshot> {
      let seen = -1;
      try {
        while (!signal.aborted) {
          if (shared.latest.version !== seen) {
            seen = shared.latest.version;
            yield shared.latest;
            continue;
          }
          if (shared.done) return;
          await waitFor(shared, signal);
        }
      } finally {
        close();
      }
    }
    return { snapshots: snapshots(), close };
  }

  /** Inbox 和布局流共用共享文档失效事件；远端机器在共享失效之外保留低频兜底复核外部写入。 */
  async *placements(core: CoreSession, signal: AbortSignal): AsyncGenerator<ReadonlySet<string>> {
    if (this.#sharedEvents) {
      while (!signal.aborted) {
        const pollStop = new AbortController();
        try {
          const subscription = await this.subscribe(core, signal);
          const poller = core.machine
            ? this.#pollMachineLayout(core, AbortSignal.any([signal, pollStop.signal]))
            : undefined;
          try {
            for await (const snapshot of subscription.snapshots) yield placed(snapshot);
          } finally {
            pollStop.abort();
            subscription.close();
            await poller;
          }
        } catch {
          pollStop.abort();
          // 布局暂时不可读仍可投影终端事实；下次读到后再更新窗格归属。
        }
        await delay(1_000, undefined, { signal });
      }
      return;
    }

    const documents = core.documents(signal);
    if (documents.watch) {
      while (!signal.aborted) {
        try {
          const subscription = await this.subscribe(core, signal);
          try {
            for await (const snapshot of subscription.snapshots) yield placed(snapshot);
          } finally {
            subscription.close();
          }
        } catch {
          // 布局暂时不可读仍可投影终端事实；下次读到后再更新窗格归属。
        }
        await delay(1_000, undefined, { signal });
      }
      return;
    }
    let version: number | undefined;
    while (!signal.aborted) {
      try {
        const snapshot = await readLayout(documents);
        if (version !== snapshot.version) {
          version = snapshot.version;
          yield placed(snapshot);
        }
      } catch {
        // 远端布局暂时不可用时保留上次窗格归属，终端事实仍可继续更新。
      }
      await delay(MACHINE_POLL_MS, undefined, { signal });
    }
  }

  async #pollMachineLayout(core: CoreSession, signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        await delay(MACHINE_POLL_MS, undefined, { signal });
      } catch {
        return;
      }
      if (signal.aborted) return;
      try {
        const latestCore = (await this.#coreSessions?.find(core.coreId, signal)) ?? core;
        const snapshot = await readLayout(latestCore.documents(signal));
        this.notify(core.coreId, snapshot);
      } catch {
        // 机器目标暂时不可达时跳过本轮，待恢复信号或下轮复核。
      }
    }
  }

  #create(core: CoreSession, latest: LayoutSnapshot): Feed {
    const controller = new AbortController();
    const feed: Feed = {
      coreId: core.coreId,
      controller,
      latest,
      waiters: new Set(),
      done: false,
      subscribers: 0,
    };
    this.#feeds.set(core.coreId, feed);

    if (this.#sharedEvents) {
      this.#attachSharedInvalidation(core, feed, this.#sharedEvents);
      return feed;
    }

    const documents = core.documents(controller.signal);
    void (async () => {
      try {
        for await (const snapshot of watchLayout(documents, controller.signal)) {
          if (controller.signal.aborted) return;
          feed.latest = snapshot;
          wake(feed);
        }
      } finally {
        feed.done = true;
        wake(feed);
      }
    })();
    return feed;
  }

  #attachSharedInvalidation(
    initialCore: CoreSession,
    feed: Feed,
    sharedEvents: SharedDocInvalidationSource,
  ): void {
    const { signal } = feed.controller;
    let reading = false;
    let pending = false;
    let retryDelay = RETRY_MIN_MS;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const clearRetry = () => {
      if (retryTimer !== undefined) {
        clearTimeout(retryTimer);
        retryTimer = undefined;
      }
    };

    const scheduleRead = () => {
      if (signal.aborted || feed.done) return;
      clearRetry();
      if (reading) {
        pending = true;
        return;
      }
      void runRead();
    };

    const runRead = async () => {
      if (reading || signal.aborted || feed.done) return;
      reading = true;
      try {
        while (!signal.aborted && !feed.done) {
          pending = false;
          try {
            // 每次补读优先从 CoreSessions 查最新代次会话（重连后直接复用新 CoreRpcSession，零短连接回退）。
            const activeCore = (await this.#coreSessions?.find(feed.coreId, signal)) ?? initialCore;
            const snapshot = await readLayout(activeCore.documents(signal));
            retryDelay = RETRY_MIN_MS;
            if (signal.aborted || feed.done) return;
            if (snapshot.version !== feed.latest.version) {
              feed.latest = snapshot;
              wake(feed);
            }
          } catch (error) {
            if (signal.aborted || feed.done) return;
            if (error instanceof CoreIdentityChangedError) {
              feed.done = true;
              if (this.#feeds.get(feed.coreId) === feed) this.#feeds.delete(feed.coreId);
              wake(feed);
              return;
            }
            const waitMs = retryDelay;
            retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
            clearRetry();
            retryTimer = setTimeout(() => {
              retryTimer = undefined;
              scheduleRead();
            }, waitMs);
            return;
          }
          if (!pending) return;
        }
      } finally {
        reading = false;
      }
    };

    const unsubscribe = sharedEvents.onDocInvalidated((event) => {
      if (signal.aborted || feed.done) return;
      if (event.coreId !== feed.coreId || event.docName !== LAYOUT_DOCUMENT) return;
      if (
        event.reason === "event" &&
        event.version !== undefined &&
        event.version <= feed.latest.version &&
        retryTimer === undefined
      ) {
        return;
      }
      scheduleRead();
    });

    signal.addEventListener(
      "abort",
      () => {
        clearRetry();
        unsubscribe();
        feed.done = true;
        wake(feed);
      },
      { once: true },
    );
  }
}
