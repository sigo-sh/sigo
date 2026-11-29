import type { CoreSession } from "@sigo/environment/server";
import type { LayoutSnapshot } from "@sigo/layout/contract";
import { readLayout, watchLayout } from "@sigo/layout/server";

// 每个 core 一条布局推送（SIGO-196）：多个窗口/标签页订同一个 core 时共用一个 core 订阅和一份最新快照，
// 每个 HTTP 流只拿自己的引用；最后一个消费方离开时中止上游并删掉这份 feed。
// 订阅对象带显式的 close()：HTTP 流在还没读第一帧就被取消时，不会执行生成器的 finally。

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
  /** 放掉这个消费方；可重复调用，最后一个离开时一并关闭 core 订阅。 */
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

/**
 * 布局推送的共享 hub：按 coreId 合并订阅。`subscribe` 先读一次当前文档（core 不在时直接抛错，
 * 由接口回 404/503），再挂到共享 feed 上；每个订阅从最新快照开始，落后时只拿最新一份。
 */
export class LayoutWatchHub {
  readonly #feeds = new Map<string, Feed>();

  async subscribe(core: CoreSession, signal: AbortSignal): Promise<LayoutSubscription> {
    let feed = this.#feeds.get(core.coreId);
    if (!feed) {
      // 首次读文档失败时不要留下 feed：接口按 layout_unavailable 回复，下一次请求重新试。
      const latest = await readLayout(core.documents(signal));
      // 两个请求同时到达时只留先建好的那份。
      feed = this.#feeds.get(core.coreId) ?? this.#create(core, latest);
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
}
