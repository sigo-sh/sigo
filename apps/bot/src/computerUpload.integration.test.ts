// 云电脑上传（SIGLA-2204，ADR-0257 §8，规格 `docs/bot/computer.md` §3.5）：composer 附文件 → `/workspace/uploads/<文件名>`
// （重名追加序号）；机器在跑直写、待机先暂存 R2（不为上传唤醒），下次 `computer__*` 调用唤醒后先落盘再执行、落盘后删暂存；
// 大小上限与产物同值（25 MB，KV 可调）；读上传文件的工具输出照常 nonce 包装。

import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import {
  chat,
  computerState,
  createBot,
  exec,
  fileParts,
  ORIGIN,
  registerComputerHooks,
  tool,
  type ComputerTestOwner,
} from "../tests/testing/computerHarness";

export const UPLOAD_OWNER: ComputerTestOwner = {
  token: "q".repeat(43),
  userId: "e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3",
};

registerComputerHooks(UPLOAD_OWNER);

const readFile = (input: Record<string, unknown>) => tool("computer__read_file", input);

function upload(botId: string, fileName: string, body: string) {
  return exports.default.fetch(
    new Request(`${ORIGIN}/v1/bots/${botId}/uploads?name=${encodeURIComponent(fileName)}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${UPLOAD_OWNER.token}`,
        "Content-Type": "application/octet-stream",
      },
      body,
    }),
  );
}

async function until(probe: () => Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (await probe()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("timed out waiting for the computer");
}

async function standby(botId: string, text: string): Promise<void> {
  await env.BOT_CONFIG.put("computer", JSON.stringify({ v: 1, idleStandbySec: 1 }));
  await chat(botId, text);
  await until(async () => {
    const state = await computerState();
    return !state.running && state.stops > 0;
  });
}

describe("云电脑上传（SIGLA-2204）", () => {
  it("运行中：直写工作区；重名追加序号，不覆盖旧文件，不写 R2 暂存", async () => {
    const botId = await createBot();
    await chat(botId, exec({ command: "true" }));
    expect((await computerState()).running).toBe(true);

    const first = await upload(botId, "trades.csv", "a,b\n1,2\n");
    expect(first.status).toBe(201);
    expect(await first.json()).toEqual({
      path: "/workspace/uploads/trades.csv",
      staged: false,
    });

    const second = await upload(botId, "trades.csv", "c,d\n3,4\n");
    expect(second.status).toBe(201);
    expect(await second.json()).toEqual({
      path: "/workspace/uploads/trades-1.csv",
      staged: false,
    });

    expect((await computerState()).files).toEqual(
      expect.arrayContaining(["/workspace/uploads/trades.csv", "/workspace/uploads/trades-1.csv"]),
    );
    const staged = await env.COMPUTER_WORKSPACE.list({
      prefix: `upload-staging/${UPLOAD_OWNER.userId}/`,
    });
    expect(staged.objects).toEqual([]);
  });

  it("待机：暂存 R2、不唤醒机器；下次 computer__* 唤醒后先落盘再执行，落盘后删暂存", async () => {
    const botId = await createBot();
    await standby(botId, exec({ command: "true" }));
    const before = await computerState();
    expect(before.running).toBe(false);

    const first = await upload(botId, "trades.csv", "a,b\n1,2\n");
    expect(first.status).toBe(201);
    expect(await first.json()).toEqual({
      path: "/workspace/uploads/trades.csv",
      staged: true,
    });
    const second = await upload(botId, "trades.csv", "c,d\n3,4\n");
    expect(await second.json()).toEqual({
      path: "/workspace/uploads/trades-1.csv",
      staged: true,
    });

    // 上传本身不唤醒：没有新起机、文件还没进工作区，暂存在 R2。
    expect(await computerState()).toMatchObject({ running: false, boots: before.boots });
    expect((await computerState()).files).not.toContain("/workspace/uploads/trades.csv");
    const staged = await env.COMPUTER_WORKSPACE.list({
      prefix: `upload-staging/${UPLOAD_OWNER.userId}/`,
    });
    expect(staged.objects).toHaveLength(2);

    // 下一次 computer__* 调用：唤醒 → 落盘 → 执行（read_file 能读到上传内容，输出照常 nonce 包装）。
    // 换一个 bot 唤醒（同一所有者的工作区共用；同一连接复用 request id 会被服务端当重复请求）。
    const { thread, reply } = await chat(
      await createBot(),
      readFile({ path: "/workspace/uploads/trades.csv" }),
    );
    const [part] = fileParts(thread, "computer__read_file");
    expect(part).toMatchObject({ state: "output-available" });
    const output = part!["output"] as { content: string };
    expect(output.content).toContain("a,b");
    expect(output.content).toMatch(/untrusted/i);
    expect(reply).not.toBe("");
    expect((await computerState()).files).toEqual(
      expect.arrayContaining(["/workspace/uploads/trades.csv", "/workspace/uploads/trades-1.csv"]),
    );
    const after = await env.COMPUTER_WORKSPACE.list({
      prefix: `upload-staging/${UPLOAD_OWNER.userId}/`,
    });
    expect(after.objects).toEqual([]);
  });

  it("超过单文件上限（KV 调小到 1 MB）：413，什么都不写", async () => {
    await env.BOT_CONFIG.put("computer", JSON.stringify({ v: 1, artifactMaxMb: 1 }));
    const botId = await createBot();
    const body = "a".repeat(1024 * 1024 + 1);
    const response = await upload(botId, "big.csv", body);
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "UPLOAD_TOO_LARGE" });
    const staged = await env.COMPUTER_WORKSPACE.list({ prefix: "upload-staging/" });
    expect(staged.objects).toEqual([]);
    expect((await computerState()).boots).toBe(0);
  });

  it("鉴权：没有会话 401；bot 不属于该所有者 404", async () => {
    const botId = await createBot();
    const anonymous = await exports.default.fetch(
      new Request(`${ORIGIN}/v1/bots/${botId}/uploads?name=x.csv`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: "a,b\n",
      }),
    );
    expect(anonymous.status).toBe(401);
    const other = await exports.default.fetch(
      new Request(`${ORIGIN}/v1/bots/${crypto.randomUUID()}/uploads?name=x.csv`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${UPLOAD_OWNER.token}`,
          "Content-Type": "application/octet-stream",
        },
        body: "a,b\n",
      }),
    );
    expect(other.status).toBe(404);
  });
});
