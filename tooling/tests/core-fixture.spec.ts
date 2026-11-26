// 守共用夹具本身：captureScreen 清行、清屏后旧字必须消失，否则「保留最后一帧」类断言会假绿；
// 协议夹具的终端地址单调递增，rm 之后不复用，否则「已被回收」类断言会被新终端顶上。
import { mkdtempSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { captureScreen, startCore } from "./core-fixture.ts";

/** 对夹具发一条换行分隔的 JSON-RPC，回 result。 */
async function rpc(socketPath: string, method: string, params: object) {
  const socket = createConnection(socketPath).setEncoding("utf8");
  try {
    socket.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) + "\n");
    let pending = "";
    for await (const chunk of socket) {
      pending += chunk;
      const newline = pending.indexOf("\n");
      if (newline >= 0) return JSON.parse(pending.slice(0, newline)).result;
    }
    throw new Error("fixture did not reply");
  } finally {
    socket.destroy();
  }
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

test("captureScreen：被背景覆盖或清掉的格子不再算画面", async ({ page }) => {
  const screen = await captureScreen(page);
  // 钩子是 init script，要经一次导航才装上。
  await page.goto("data:text/html,<canvas width=400 height=100></canvas>");
  const draw = (script: string) =>
    page.evaluate((script) => {
      const ctx = document.querySelector("canvas")!.getContext("2d")!;
      new Function("ctx", script)(ctx);
    }, script);

  await draw(`ctx.fillText("A", 0, 15); ctx.fillText("B", 10, 15); ctx.fillText("C", 0, 35);`);
  await expect.poll(screen).toBe("ABC");

  // 渲染器清一行：整行背景 fillRect 盖住第一行。
  await draw(`ctx.fillRect(0, 0, 400, 20);`);
  await expect.poll(screen).toBe("C");

  await draw(`ctx.fillText("D", 0, 15); ctx.clearRect(0, 20, 400, 20);`);
  await expect.poll(screen).toBe("D");

  // 整画布清屏。
  await draw(`ctx.fillRect(0, 0, 400, 100);`);
  await expect.poll(screen).toBe("");
});
