// 守共用夹具本身：captureScreen 清行、清屏后旧字必须消失，否则「保留最后一帧」类断言会假绿；
// cleanUp 前一步抛错时后面的收尾照样执行；协议夹具的终端地址单调递增，rm 之后不复用，否则「已被回收」类断言会被新终端顶上。
import { mkdtempSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { captureScreen, cleanUp, startCore } from "./core-fixture.ts";

/** 对夹具发一条换行分隔的 JSON-RPC，回完整回复（含 `result` 或 `error`）。 */
async function rpcReply(socketPath: string, method: string, params: object) {
  const socket = createConnection(socketPath).setEncoding("utf8");
  try {
    socket.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) + "\n");
    let pending = "";
    for await (const chunk of socket) {
      pending += chunk;
      const newline = pending.indexOf("\n");
      if (newline >= 0) return JSON.parse(pending.slice(0, newline));
    }
    throw new Error("fixture did not reply");
  } finally {
    socket.destroy();
  }
}

/** 对夹具发一条换行分隔的 JSON-RPC，回 result。 */
async function rpc(socketPath: string, method: string, params: object) {
  return (await rpcReply(socketPath, method, params)).result;
}

test("协议夹具：terminal.rm 之后新开的终端不复用旧地址", async () => {
  test.skip(!!process.env.SIGO_TEST_HC, "只守协议夹具；真实 core 的地址由 hc 分配。");
  const root = mkdtempSync("/tmp/hb-fixture-");
  const core = await startCore(join(root, "core"), "fixture-probe");
  try {
    const run = async () =>
      (await rpc(core.socketPath, "terminal.run", { argv: ["/bin/sh"] })).address as string;
    const first = await run();
    const second = await run();
    expect(await rpc(core.socketPath, "terminal.rm", { terminal: first })).toEqual({
      removed: first,
    });
    const third = await run();
    expect(new Set([first, second, third]).size).toBe(3);
  } finally {
    try {
      await core.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("协议夹具：机器 unreachable 时 attach/get/label/run 都回 unavailable", async () => {
  test.skip(!!process.env.SIGO_TEST_HC, "只守协议夹具；真实 core 的机器状态由 hc 给出。");
  const root = mkdtempSync("/tmp/hb-fixture-machine-");
  const core = await startCore(join(root, "core"), "fixture-probe", undefined, {
    machines: [
      {
        name: "tx",
        id: "machine-tx",
        state: "unreachable",
        terminals: [{ address: "t1", name: "remote shell", cwd: "/srv/app" }],
      },
    ],
  });
  try {
    for (const [method, params] of [
      ["terminal.get", { terminal: "tx/t1" }],
      ["terminal.label", { terminal: "tx/t1", labels: { "herdr.space": "sp" } }],
      ["terminal.run", { on: "tx", argv: ["/bin/sh"] }],
      ["terminal.attach", { terminal: "tx/t1", cols: 80, rows: 24, observe: true }],
    ] as const) {
      const reply = await rpcReply(core.socketPath, method, params);
      expect({ method, kind: reply.error?.data?.kind }).toEqual({ method, kind: "unavailable" });
    }
  } finally {
    try {
      await core.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("captureScreen：被背景覆盖或清掉的格子不再算画面", async ({ page }) => {
  const capture = await captureScreen(page);
  // 默认读工作台窗格的占位画布；这里是裸页面上的唯一画布。
  const screen = () => capture(page.locator("canvas"));
  // 钩子是 init script，要经一次导航才装上。
  await page.goto("data:text/html,<canvas width=400 height=100></canvas>");
  type Op = ["fillText", string, number, number] | ["fillRect" | "clearRect", ...number[]];
  const draw = (...ops: Op[]) =>
    page.evaluate((ops) => {
      const ctx = document.querySelector("canvas")!.getContext("2d")!;
      for (const [method, ...args] of ops) {
        if (method === "fillText") ctx.fillText(...(args as [string, number, number]));
        else ctx[method](...(args as [number, number, number, number]));
      }
    }, ops);

  await draw(["fillText", "A", 0, 15], ["fillText", "B", 10, 15], ["fillText", "C", 0, 35]);
  await expect.poll(screen).toBe("ABC");

  // 渲染器清一行：整行背景 fillRect 盖住第一行。
  await draw(["fillRect", 0, 0, 400, 20]);
  await expect.poll(screen).toBe("C");

  await draw(["fillText", "D", 0, 15], ["clearRect", 0, 20, 400, 20]);
  await expect.poll(screen).toBe("D");

  // 整画布清屏。
  await draw(["fillRect", 0, 0, 400, 100]);
  await expect.poll(screen).toBe("");
});

test("cleanUp：前一步抛错，后面的收尾照样执行，最后抛出第一个错误", async () => {
  const ran: string[] = [];
  await expect(
    cleanUp(
      () => {
        ran.push("app");
        throw new Error("app close failed");
      },
      async () => {
        ran.push("site");
        throw new Error("site dispose failed");
      },
      () => ran.push("core"),
      () => ran.push("root"),
    ),
  ).rejects.toThrow("app close failed");
  expect(ran).toEqual(["app", "site", "core", "root"]);
});
