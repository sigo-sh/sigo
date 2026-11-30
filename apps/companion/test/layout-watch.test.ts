import { homedir } from "node:os";

import {
  CoreIdentityChangedError,
  CoreSessions,
  type CoreDocuments,
  type CoreSession,
} from "@sigo/environment/server";
import type { LayoutDocument } from "@sigo/layout/contract";
import { watchLayout } from "@sigo/layout/server";
import { TerminalControl } from "@sigo/terminals/server";
import { expect, test } from "vitest";

import { LayoutWatchHub } from "../src/layout-watch.ts";
import { handleWorkbenchApi, TerminalReruns } from "../src/workbench.ts";

// 布局推送（SIGO-196）：core 的文档通知只带版本，watchLayout 自己补读；版本没变不重复给，
// 自己写入后的重复通知不闪一下旧布局，断线后重连补读断开期间的变化。

/** 内存文档：`watch` 在每次 `notify` 时通知一次，`drop` 让当前订阅抛错（模拟 core 断开）。 */
function fakeDocuments() {
  let current = { version: 1, value: { spaces: [] } as LayoutDocument };
  const waiting = new Set<() => void>();
  let pending = 0;
  let dropped = false;
  function notify() {
    pending += 1;
    for (const resolve of waiting) resolve();
  }
  const documents: CoreDocuments = {
    read: async () => structuredClone(current),
    async write(name, version, value) {
      if (name !== "herdr-app" || version !== current.version) return { kind: "conflict" };
      current = { version: version + 1, value: structuredClone(value) as LayoutDocument };
      notify();
      return { kind: "result", value: { version: current.version } };
    },
    async *watch(_name, signal) {
      yield;
      while (!signal.aborted) {
        while (true) {
          if (pending > 0 || dropped || signal.aborted) break;
          let received!: () => void;
          await new Promise<void>((resolve) => {
            received = resolve;
            waiting.add(resolve);
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
          waiting.delete(received);
        }
        if (signal.aborted) return;
        if (dropped) {
          dropped = false;
          throw new Error("Core subscription ended.");
        }
        pending = Math.max(0, pending - 1);
        yield;
      }
    },
  };
  return {
    documents,
    notify,
    /** 外部客户端直接写一版（不经 server）。 */
    async replace(value: LayoutDocument) {
      current = { version: current.version + 1, value };
      notify();
    },
    drop() {
      dropped = true;
      notify();
    },
    version: () => current.version,
  };
}

async function nextWithin<T>(generator: AsyncGenerator<T>, ms = 2000) {
  return Promise.race([
    generator.next(),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Watch did not yield in time.")), ms),
    ),
  ]);
}

test("先给当前快照，文档变化时再给新快照；同一版本不重复给", async () => {
  const layout = fakeDocuments();
  const abort = new AbortController();
  const snapshots = watchLayout(layout.documents, abort.signal);
  expect((await nextWithin(snapshots)).value).toMatchObject({ version: 1 });

  await layout.replace({ spaces: [] });
  expect((await nextWithin(snapshots)).value).toMatchObject({ version: 2 });

  // 重复通知读到同一个版本：不再给，界面不会因为一次写入闪回旧布局。
  layout.notify();
  layout.notify();
  await expect(
    Promise.race([
      snapshots.next(),
      new Promise((resolve) => setTimeout(() => resolve("pending"), 150)),
    ]),
  ).resolves.toBe("pending");

  abort.abort();
  await expect(snapshots.next()).resolves.toEqual({ done: true, value: undefined });
});

test("断线后重连，补读断开期间写入的最新文档", async () => {
  const layout = fakeDocuments();
  const abort = new AbortController();
  const snapshots = watchLayout(layout.documents, abort.signal);
  expect((await nextWithin(snapshots)).value).toMatchObject({ version: 1 });

  // 断开期间外部客户端改名：订阅收不到通知，重连时的首次通知只要读一次就能补上。
  layout.drop();
  await layout.replace({ spaces: [] });
  const recovered = await nextWithin(snapshots);
  expect(recovered.value).toMatchObject({ version: 2, value: { spaces: [] } });
  abort.abort();
  await expect(snapshots.next()).resolves.toEqual({ done: true, value: undefined });
});

test("core 身份变化时结束生成器，不再无限重连旧快照（SIGO-195 review C5）", async () => {
  let reads = 0;
  const documents: CoreDocuments = {
    async read() {
      reads += 1;
      return { version: 1, value: { spaces: [] } };
    },
    async write() {
      return { kind: "conflict" };
    },
    async *watch() {
      yield;
      throw new CoreIdentityChangedError();
    },
  };
  const abort = new AbortController();
  const snapshots = watchLayout(documents, abort.signal);
  await expect(snapshots.next()).resolves.toMatchObject({ done: false, value: { version: 1 } });
  await expect(snapshots.next()).resolves.toEqual({ done: true, value: undefined });
  // 没有退避重连：身份不符时重连只会再失败。
  expect(reads).toBe(1);
});

test("环境不支持文档通知时不产出，调用方退回轮询", async () => {
  const layout = fakeDocuments();
  const documents: CoreDocuments = {
    read: layout.documents.read,
    write: layout.documents.write,
  };
  const abort = new AbortController();
  const snapshots = watchLayout(documents, abort.signal);
  await expect(snapshots.next()).resolves.toEqual({ done: true, value: undefined });
});

/** 一个 core，文档读写由内存替身提供；`watch` 换掉时用来验证旧环境回 501。 */
function fakeCore(documents: (signal: AbortSignal) => CoreDocuments): CoreSession {
  const unused = (): never => {
    throw new Error("这个测试只读布局。");
  };
  return {
    coreId: "core-1",
    name: "core",
    directory: { cores: [] },
    documents,
    follow: unused,
    terminal: unused,
    observe: unused,
    run: unused,
    kill: unused,
    label: unused,
    screen: unused,
    openActive: unused,
    input: unused,
  };
}

function workbench(documents: (signal: AbortSignal) => CoreDocuments) {
  const core = fakeCore(documents);
  class OneCore extends CoreSessions {
    override async find(coreId: string) {
      return coreId === core.coreId ? core : undefined;
    }
  }
  const coreSessions = new OneCore([]);
  const options = {
    coreSessions,
    environmentId: "env-1",
    terminalControl: new TerminalControl(coreSessions, "env-1"),
    reruns: new TerminalReruns(coreSessions, "env-1"),
    layoutWatches: new LayoutWatchHub(),
  };
  let active = true;
  const access = {
    controlScopeId: "scope",
    mayControl: () => true,
    holder: () => ({ kind: "computer" }) as const,
    active: () => active,
    authorize: () => undefined,
    watch: () => () => {},
  };
  return {
    options,
    access,
    close: () => {
      active = false;
    },
  };
}

async function readLines(reader: ReadableStreamDefaultReader<string>, count: number) {
  let text = "";
  while (text.split("\n").length <= count) {
    const { done, value } = await reader.read();
    if (done) break;
    text += value;
  }
  return text
    .split("\n")
    .slice(0, count)
    .map((line): unknown => JSON.parse(line));
}

test("/api/layout/watch：先发快照，文档变化再发；取消后放掉 core 订阅", async () => {
  const layout = fakeDocuments();
  let opened = 0;
  let released = 0;
  const { options, access } = workbench(() => ({
    read: layout.documents.read,
    write: layout.documents.write,
    async *watch(name, watchSignal) {
      opened += 1;
      try {
        yield* layout.documents.watch!(name, watchSignal);
      } finally {
        released += 1;
      }
    },
  }));
  const response = await handleWorkbenchApi(
    {
      method: "POST",
      path: "/api/layout/watch",
      json: async () => ({ coreId: "core-1" }),
    },
    options,
    access,
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/x-ndjson");
  if (!response.body) throw new Error("布局流没有响应体。");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  expect(await readLines(reader, 1)).toEqual([
    { kind: "snapshot", snapshot: { version: 1, value: { spaces: [] } }, home: homedir() },
  ]);
  expect(opened).toBe(1);

  await layout.replace({ spaces: [] });
  expect(await readLines(reader, 1)).toEqual([
    { kind: "snapshot", snapshot: { version: 2, value: { spaces: [] } }, home: homedir() },
  ]);

  await reader.cancel();
  await expect.poll(() => released).toBe(1);
});

test("/api/layout/watch：推送带首终端落点，不读 Git", async () => {
  const layout = fakeDocuments();
  await layout.replace({
    spaces: [
      {
        id: "sp-a",
        name: "",
        folder: "/repo",
        tabs: [
          {
            id: "tb-a",
            name: "",
            root: {
              id: "tb-a",
              type: "row",
              children: [{ id: "p-a", type: "block", content: { terminal: "t1" } }],
            },
          },
        ],
      },
    ],
  });
  const base = workbench(() => layout.documents);
  const options = {
    ...base.options,
    repositories: {
      cwds: () => new Map([["t1", "/repo/apps/web"]]),
      projectorFor: () => ({
        project: async () => undefined,
        addWorktree: async () => ({ kind: "rejected" as const, reason: "failed" as const }),
      }),
    },
  };
  const response = await handleWorkbenchApi(
    { method: "POST", path: "/api/layout/watch", json: async () => ({ coreId: "core-1" }) },
    options,
    base.access,
  );
  expect(response.status).toBe(200);
  if (!response.body) throw new Error("布局流没有响应体。");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  expect(await readLines(reader, 1)).toEqual([
    {
      kind: "snapshot",
      snapshot: { version: 2, value: { spaces: [expect.objectContaining({ id: "sp-a" })] } },
      places: { "sp-a": "/repo/apps/web" },
      home: homedir(),
    },
  ]);
  await reader.cancel();
});

test("/api/layout/watch：旧环境没有文档通知时 501，读不到 core 时 404", async () => {
  const layout = fakeDocuments();
  const old = workbench(() => ({
    read: layout.documents.read,
    write: layout.documents.write,
  }));
  const response = await handleWorkbenchApi(
    { method: "POST", path: "/api/layout/watch", json: async () => ({ coreId: "core-1" }) },
    old.options,
    old.access,
  );
  expect({ status: response.status, body: await response.json() }).toEqual({
    status: 501,
    body: { error: "watch_unavailable" },
  });

  const missing = workbench(() => ({
    read: layout.documents.read,
    write: layout.documents.write,
    ...(layout.documents.watch && {
      watch: layout.documents.watch.bind(layout.documents),
    }),
  }));
  const notFound = await handleWorkbenchApi(
    { method: "POST", path: "/api/layout/watch", json: async () => ({ coreId: "other" }) },
    missing.options,
    missing.access,
  );
  expect(notFound.status).toBe(404);
  await notFound.body?.cancel();
});
