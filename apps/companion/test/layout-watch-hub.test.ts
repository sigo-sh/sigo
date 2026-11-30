import type { CoreSession } from "@sigo/environment/server";
import type { LayoutDocument } from "@sigo/layout/contract";
import { expect, test } from "vitest";

import { LayoutWatchHub } from "../src/layout-watch.ts";

// 布局推送 hub（SIGO-196 review F6）：多个窗口/标签页订同一个 core 时共用一条 core 订阅；
// 逐个关闭消费方，最后一个离开才中止上游并允许下一次重新订阅。

function fakeCore() {
  let version = 1;
  let opens = 0;
  let aborts = 0;
  const waiting = new Set<() => void>();
  function wake() {
    for (const resolve of waiting) resolve();
  }
  const documents = {
    read: async () => ({ version, value: { spaces: [] } as LayoutDocument }),
    write: async () => ({ kind: "conflict" as const }),
    async *watch(_name: string, signal: AbortSignal) {
      opens += 1;
      try {
        yield;
        while (!signal.aborted) {
          await new Promise<void>((resolve) => {
            waiting.add(resolve);
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
          waiting.delete(resolveOf(waiting));
          if (signal.aborted) return;
          yield;
        }
      } finally {
        aborts += 1;
      }
    },
  };
  const core = {
    coreId: "core-1",
    name: "core",
    directory: { cores: [] },
    documents: () => documents,
    terminal: () => {
      throw new Error("unused");
    },
    observe: () => {
      throw new Error("unused");
    },
    run: () => {
      throw new Error("unused");
    },
    kill: () => {
      throw new Error("unused");
    },
    screen: () => {
      throw new Error("unused");
    },
    openActive: () => {
      throw new Error("unused");
    },
    input: () => {
      throw new Error("unused");
    },
  } as unknown as CoreSession;
  return {
    core,
    counts: () => ({ opens, aborts }),
    /** 外部客户端写一版并通知订阅。 */
    async write() {
      version += 1;
      wake();
    },
  };
}

function resolveOf(waiting: Set<() => void>) {
  return waiting.values().next().value ?? (() => undefined);
}

async function nextWithin<T>(generator: AsyncGenerator<T>, ms = 2000) {
  return Promise.race([
    generator.next(),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("没有在时限内拿到快照。")), ms),
    ),
  ]);
}

test("两个订阅者共用一条 core 订阅，逐个释放后上游才关闭", async () => {
  const fake = fakeCore();
  const hub = new LayoutWatchHub();
  const abortA = new AbortController();
  const abortB = new AbortController();
  const a = await hub.subscribe(fake.core, abortA.signal);
  const b = await hub.subscribe(fake.core, abortB.signal);
  expect((await nextWithin(a.snapshots)).value).toMatchObject({ version: 1 });
  expect((await nextWithin(b.snapshots)).value).toMatchObject({ version: 1 });
  await expect.poll(() => fake.counts().opens).toBe(1);

  await fake.write();
  expect((await nextWithin(a.snapshots)).value).toMatchObject({ version: 2 });
  expect((await nextWithin(b.snapshots)).value).toMatchObject({ version: 2 });

  a.close();
  a.close();
  expect(fake.counts()).toMatchObject({ opens: 1, aborts: 0 });
  await fake.write();
  expect((await nextWithin(b.snapshots)).value).toMatchObject({ version: 3 });

  b.close();
  await expect.poll(() => fake.counts().aborts).toBe(1);

  // 全部离开后重新订阅会新建上游。
  const abortC = new AbortController();
  const c = await hub.subscribe(fake.core, abortC.signal);
  expect((await nextWithin(c.snapshots)).value).toMatchObject({ version: 3 });
  await expect.poll(() => fake.counts().opens).toBe(2);
  c.close();
  abortA.abort();
  abortB.abort();
  abortC.abort();
});
