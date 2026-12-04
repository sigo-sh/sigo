import { beforeAll, describe, expect, it, vi } from "vitest";

import { createTerminalEngine, type WorkerPort } from "./engine.ts";
import { loadVtModule, vtWasmPath } from "./node.ts";
import type { FromWorker, ToWorker } from "./protocol.ts";
import { ScreenReader } from "./screen.ts";
import { WRITE_SLICE_BYTES } from "./vt.ts";
import { startVtWorker, SYNC_OUTPUT_TIMEOUT_MS } from "./worker.ts";

const available = vtWasmPath() !== undefined || process.env.CI !== undefined;
const encoder = new TextEncoder();
let module: WebAssembly.Module;

/** 内存 WorkerScope：同步驱动 startVtWorker，便于观测同步发布、帧号变化与优先级调度。 */
function createMemoryWorker() {
  let onMessage: ((message: unknown) => void) | undefined;
  const posted: FromWorker[] = [];
  const screens = new Map<string, SharedArrayBuffer>();
  const replies = new Map<number, (message: FromWorker) => void>();

  startVtWorker({
    postMessage(message) {
      posted.push(message);
      if (message.t === "screen") screens.set(message.id, message.buffer);
      if (message.t === "reply" || message.t === "failed") {
        const resolve = replies.get(message.req);
        replies.delete(message.req);
        resolve?.(message);
      }
    },
    onMessage(handler) {
      onMessage = handler;
    },
  });

  const deliver = (message: ToWorker) => {
    onMessage?.(message);
  };

  let nextReq = 1;
  const request = (build: (req: number) => ToWorker) =>
    new Promise<FromWorker>((resolve) => {
      const req = nextReq++;
      replies.set(req, resolve);
      deliver(build(req));
    });

  return { posted, screens, deliver, request };
}

async function initMemoryWorker() {
  const worker = createMemoryWorker();
  worker.deliver({ t: "init", module, memoryLimitBytes: 512 * 1024 * 1024 });
  await expect.poll(() => worker.posted.some((m) => m.t === "ready")).toBe(true);
  return worker;
}

describe.runIf(available)("解析 worker 调度与积压发布节制（SIGO-323）", () => {
  beforeAll(async () => {
    module = await loadVtModule();
  });

  it("空载小包同步解析并发布进 SAB，不经多余宏任务跳转", async () => {
    const worker = await initMemoryWorker();
    worker.deliver({ t: "mount", id: "a", cols: 40, rows: 6, scrollback: 100 });
    const buffer = worker.screens.get("a");
    if (!buffer) throw new Error("未收到屏幕 SAB");
    const screen = new ScreenReader(buffer);
    const before = screen.read();
    if (!before) throw new Error("未读到初始画面");

    // 同步投递单键回显，不 await 任何宏任务/微任务，SAB 当场已更新。
    worker.deliver({ t: "write", id: "a", bytes: encoder.encode("x") });
    const after = screen.read();
    if (!after) throw new Error("未读到更新画面");
    expect(after.frame).toBe(before.frame + 1);
    expect(screen.lines()[0]).toBe("x");
  });

  it("积压期节制 64 KiB 切片级冗余 publish，同时 flush 与 DEC 2026 语义完整", async () => {
    const worker = await initMemoryWorker();
    worker.deliver({ t: "mount", id: "a", cols: 60, rows: 10, scrollback: 1000 });
    const buffer = worker.screens.get("a");
    if (!buffer) throw new Error("未收到屏幕 SAB");
    const screen = new ScreenReader(buffer);
    const initial = screen.read();
    if (!initial) throw new Error("未读到初始画面");

    // 连续压入 16 个 64 KiB 切片（1 MiB）加末尾标记行：中间不应每个 64 KiB 切片都 publish 一次。
    const slice = encoder
      .encode(`${"A".repeat(60)}\r\n`.repeat(Math.ceil(WRITE_SLICE_BYTES / 62)))
      .subarray(0, WRITE_SLICE_BYTES);
    for (let i = 0; i < 16; i += 1) worker.deliver({ t: "write", id: "a", bytes: slice });
    worker.deliver({ t: "write", id: "a", bytes: encoder.encode("\r\nEND-MARKER") });

    const reply = await worker.request((req) => ({ t: "flush", req }));
    expect(reply.t).toBe("reply");
    const afterFlood = screen.read();
    if (!afterFlood) throw new Error("未读到刷屏后画面");
    expect(screen.lines().some((line) => line.includes("END-MARKER"))).toBe(true);
    // 16+ 切片的连续积压，SAB 发布次数远低于 16 次（节制冗余发布）。
    expect(afterFlood.frame - initial.frame).toBeLessThan(10);

    // DEC 2026 同步输出压住发布，超时后放行，关闭后恢复。
    const beforeSync = afterFlood.frame;
    worker.deliver({ t: "write", id: "a", bytes: encoder.encode("\x1b[?2026h\r\nHELD-LINE") });
    await worker.request((req) => ({ t: "flush", req }));
    expect(screen.read()?.frame).toBe(beforeSync);

    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(Date.now() + SYNC_OUTPUT_TIMEOUT_MS + 50);
    try {
      worker.deliver({ t: "write", id: "a", bytes: encoder.encode("!") });
      await worker.request((req) => ({ t: "flush", req }));
      const afterTimeout = screen.read();
      expect(afterTimeout?.frame).toBeGreaterThan(beforeSync);
      expect(screen.lines().some((line) => line.includes("HELD-LINE!"))).toBe(true);
    } finally {
      nowSpy.mockRestore();
    }
    worker.deliver({ t: "write", id: "a", bytes: encoder.encode("\x1b[?2026l\r\nRELEASED") });
    await worker.request((req) => ({ t: "flush", req }));
    expect(screen.read()?.frame).toBeGreaterThan(beforeSync);
    expect(screen.lines().some((line) => line.includes("RELEASED"))).toBe(true);
  });

  it("同 worker 内聚焦/小队列终端优先于刷屏终端执行 feed 与 publish", async () => {
    const worker = await initMemoryWorker();
    worker.deliver({ t: "mount", id: "flood", cols: 60, rows: 10, scrollback: 1000 });
    worker.deliver({ t: "mount", id: "focus", cols: 60, rows: 10, scrollback: 1000 });
    worker.deliver({ t: "priority", id: "focus" });

    const floodBuf = worker.screens.get("flood");
    const focusBuf = worker.screens.get("focus");
    if (!floodBuf || !focusBuf) throw new Error("未收到屏幕 SAB");
    const floodScreen = new ScreenReader(floodBuf);
    const focusScreen = new ScreenReader(focusBuf);
    floodScreen.read();
    focusScreen.read();

    // 先往 flood 灌 2 MiB 积压（含末尾标记 FLOOD-END），再往 focus 写单字节回显。
    const chunk = encoder.encode(`${"F".repeat(58)}\r\n`.repeat(1100));
    for (let i = 0; i < 32; i += 1) worker.deliver({ t: "write", id: "flood", bytes: chunk });
    worker.deliver({ t: "write", id: "flood", bytes: encoder.encode("\r\nFLOOD-END") });
    worker.deliver({ t: "write", id: "focus", bytes: encoder.encode("Z") });

    // focus 应在 flood 远未排空（还没看到 FLOOD-END）前就已立刻发布 "Z"。
    focusScreen.read();
    floodScreen.read();
    expect(focusScreen.lines()[0]).toBe("Z");
    expect(floodScreen.lines().some((line) => line.includes("FLOOD-END"))).toBe(false);

    // 最终 flush 后 flood 的全部内容也完整到位。
    await worker.request((req) => ({ t: "flush", req }));
    floodScreen.read();
    expect(floodScreen.lines().some((line) => line.includes("FLOOD-END"))).toBe(true);
  });

  it("TerminalEngine.setPriority 与 write({ transfer: true }) 正确路由并零拷贝转移独占缓冲", async () => {
    const calls: { message: ToWorker; transfer: Transferable[] | undefined }[] = [];
    const spawn = (): WorkerPort => ({
      postMessage(message, transfer) {
        calls.push({ message, transfer });
      },
      listen() {
        // 纯路由断言无需回复
      },
      terminate() {
        // 无需释放
      },
    });
    const engine = createTerminalEngine({ module, spawn, workers: 2 });
    try {
      engine.mount("t1", { cols: 80, rows: 24 });
      engine.mount("t2", { cols: 80, rows: 24 });
      engine.setPriority("t2");
      expect(calls.some((c) => c.message.t === "priority" && c.message.id === "t2")).toBe(true);

      const copyBuf = new Uint8Array([1, 2, 3]);
      engine.write("t1", copyBuf);
      await Promise.resolve();
      expect(calls.at(-1)?.transfer).toBeUndefined();

      const ownBuf = new Uint8Array([4, 5, 6]);
      engine.write("t1", ownBuf, { transfer: true });
      await Promise.resolve();
      expect(calls.at(-1)?.transfer).toEqual([ownBuf.buffer]);

      // subarray 视图不转移整个底层 buffer，避免误伤同缓冲其他切片。
      const parent = new Uint8Array(16);
      const view = parent.subarray(4, 8);
      engine.write("t1", view, { transfer: true });
      await Promise.resolve();
      expect(calls.at(-1)?.transfer).toBeUndefined();
    } finally {
      engine.dispose();
    }
  });

  it("early 回放期间同步快路径触发内存溢出后立即中止，不执行后续写入也不重复上报 overflow", async () => {
    const worker = createMemoryWorker();
    // 在 init 完成前先入队 mount 与两条小包 write（都会进入 early 队列，init 后同步回放）。
    worker.deliver({ t: "init", module, memoryLimitBytes: 1 });
    worker.deliver({ t: "mount", id: "a", cols: 40, rows: 6, scrollback: 100 });
    worker.deliver({ t: "write", id: "a", bytes: encoder.encode("FIRST") });
    worker.deliver({ t: "write", id: "a", bytes: encoder.encode("SECOND") });

    await expect.poll(() => worker.posted.some((m) => m.t === "overflow")).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 10));

    // 只上报一次 overflow，且第二条写入（SECOND）已被中止未发布到屏幕。
    const overflows = worker.posted.filter((m) => m.t === "overflow");
    expect(overflows).toHaveLength(1);
    const buffer = worker.screens.get("a");
    if (!buffer) throw new Error("未收到屏幕 SAB");
    const screen = new ScreenReader(buffer);
    screen.read();
    expect(screen.lines()[0]).toBe("FIRST");
  });
});
