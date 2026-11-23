// 所有者 DO 存储硬上限（SIG-138，ADR-0328 §4）：`sql.databaseSize` 打桩越过硬上限 → 聊天 Run、Routine Run、云电脑命令、上传回
// `owner_storage_full`；读、审批结算照常；越线推送一次；回到线下自动恢复。打桩只在本所有者的 DO 实例上（不动全局 KV，别的文件并行不受影响）。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";

import { RunRejectedError, type Approval } from "@sigla/bot/server";

import {
  call,
  chat,
  computerState,
  connect,
  createBot,
  exec,
  execParts,
  ORIGIN,
  OWNER,
  ownerStub,
  registerComputerHooks,
  STORAGE_OWNER,
  waitFor,
  type Frame,
} from "../tests/testing/computerHarness";
import { kernelOf } from "../tests/testing/ownerKernel";
import { createOwnerStores } from "./owner/ownerStores";

registerComputerHooks(STORAGE_OWNER);

const GB = 1024 * 1024 * 1024;
/** 越过缺省硬上限 6 GB。 */
const FULL = 7 * GB;

const PROPOSAL = {
  name: "BTC dip watch",
  task: "Tell me when BTC drops below 60000.",
  trigger: {
    type: "condition",
    v: 1,
    intervalMin: 15,
    conditions: [{ kind: "price_cross", v: 1, coin: "BTC", direction: "below", price: "60000" }],
  },
  modelSlot: "check",
};

/** 打桩本所有者 DO 的 `sql.databaseSize`（null = 撤掉桩，回到真实值）。 */
async function stubDatabaseSize(bytes: number | null): Promise<void> {
  await runInDurableObject(ownerStub(), (_instance, state) => {
    const sql = state.storage.sql as unknown as Record<string, unknown>;
    if (bytes === null) delete sql["databaseSize"];
    else Object.defineProperty(sql, "databaseSize", { configurable: true, get: () => bytes });
  });
}

/** 发一条消息，等这轮的 done 帧（被拒时线程里不会有助手回复，不能用 `chat`）。 */
async function send(botId: string, text: string): Promise<Frame> {
  const { ws, frames } = await connect(botId);
  await waitFor(frames, () => frames.some((frame) => frame["type"] === "sigla_thread_sync"));
  ws.send(
    JSON.stringify({
      type: "cf_agent_use_chat_request",
      id: "s1",
      init: {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit-message",
          messages: [{ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }] }],
          sessionToken: OWNER.token,
        }),
      },
    }),
  );
  const done = () =>
    frames.find(
      (frame) =>
        frame["type"] === "cf_agent_use_chat_response" &&
        frame["id"] === "s1" &&
        frame["done"] === true,
    );
  await waitFor(frames, () => done() !== undefined);
  ws.close(1000);
  return done()!;
}

function runCount(botId: string): Promise<number> {
  return runInDurableObject(
    ownerStub(),
    (_i, state) => createOwnerStores(state.storage).runs.listByBot(botId, 100).length,
  );
}

async function storageFullIntents(): Promise<unknown[]> {
  const server = env.SERVER as unknown as {
    pushedIntents(): Promise<{ userId: string; template: { key: string } }[]>;
  };
  return (await server.pushedIntents()).filter(
    (intent) =>
      intent.userId === STORAGE_OWNER.userId && intent.template.key === "owner_storage_full",
  );
}

function upload(botId: string): Promise<Response> {
  return exports.default.fetch(
    new Request(`${ORIGIN}/v1/bots/${botId}/uploads?name=notes.txt`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${OWNER.token}`,
        "Content-Type": "application/octet-stream",
      },
      body: new TextEncoder().encode("hello"),
    }),
  );
}

describe("所有者存储硬上限（ADR-0328 §4）", () => {
  it("越线：聊天 / Routine Run / 上传回 owner_storage_full，读与审批结算照常，推送一次；回到线下恢复", async () => {
    const botId = await createBot();
    // 先在线下建一张待批的卡（越线后要能结算）
    const proposed = await chat(botId, `[tool:propose_routine@${JSON.stringify(PROPOSAL)}]`);
    expect(proposed.reply).not.toBe("");
    const [pending] = await runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage).approvals.listUnresolved(botId),
    );
    expect(pending).toMatchObject({ status: "pending" });
    const runsBefore = await runCount(botId);
    const intentsBefore = (await storageFullIntents()).length;

    await stubDatabaseSize(FULL);
    try {
      // 聊天：提交前拒，不产生 Run
      expect(await send(botId, "hello")).toMatchObject({
        body: "owner_storage_full",
        outcome: "error",
        error: true,
      });
      expect(await runCount(botId)).toBe(runsBefore);
      // Routine Run（服务端派活同一受理入口）
      const routine = await runInDurableObject(ownerStub(), async (instance) => {
        const runtime = (
          kernelOf(instance) as unknown as {
            runtime: { submit(botId: string, input: unknown, runId: string): Promise<unknown> };
          }
        ).runtime;
        return runtime.submit(botId, { text: "routine task", source: "routine" }, "rt-full").then(
          () => null,
          (error: unknown) => error,
        );
      });
      expect(routine).toBeInstanceOf(RunRejectedError);
      expect((routine as RunRejectedError).reason).toBe("owner_storage_full");
      // 上传：507
      const uploaded = await upload(botId);
      expect(uploaded.status).toBe(507);
      expect(await uploaded.json()).toEqual({ error: "OWNER_STORAGE_FULL" });
      // 再拒一次也只推一次
      await send(botId, "again");
      await vi.waitFor(
        async () => expect(await storageFullIntents()).toHaveLength(intentsBefore + 1),
        {
          timeout: 10_000,
          interval: 100,
        },
      );

      // 读照常
      expect((await call("/bots")).status).toBe(200);
      expect((await call(`/bots/${botId}/runs`)).status).toBe(200);
      // 审批结算照常
      const decided = await call(`/bots/${botId}/approvals/${(pending as Approval).id}`, {
        method: "POST",
        body: { approved: true },
      });
      expect(decided.status).toBe(200);
      // 批准即执行（建出 Routine）
      expect(await decided.json()).toMatchObject({ approval: { status: "executed" } });
    } finally {
      await stubDatabaseSize(null);
    }

    // 回到线下：自动恢复
    // `chat` 认「线程最后一条是助手」即返回（一 bot 一轮的约定），这里第二轮：等 done 帧再数 Run
    expect(await send(botId, "back again")).not.toMatchObject({ outcome: "error" });
    await vi.waitFor(async () => expect(await runCount(botId)).toBe(runsBefore + 1), {
      timeout: 20_000,
      interval: 100,
    });
    expect((await upload(botId)).status).toBe(201);
    expect(await storageFullIntents()).toHaveLength(intentsBefore + 1);
  }, 120_000);

  it("Run 进行中越线：云电脑命令不执行、不起机，回 owner_storage_full；Run 照常收尾", async () => {
    const botId = await createBot();
    // 受理之后、第一次模型调用之前越线（受理那一刻还在线下）
    await runInDurableObject(ownerStub(), (instance, state) => {
      const runtime = (kernelOf(instance) as unknown as { runtime: Record<string, unknown> })
        .runtime;
      const real = (runtime["beforeTurn"] as (context: unknown) => Promise<unknown>).bind(runtime);
      runtime["beforeTurn"] = (context: unknown) => {
        Object.defineProperty(state.storage.sql, "databaseSize", {
          configurable: true,
          get: () => FULL,
        });
        return real(context);
      };
    });
    try {
      const { thread } = await chat(botId, exec({ command: "echo hi" }));
      expect(execParts(thread)).toMatchObject([{ output: { error: "owner_storage_full" } }]);
      expect(await computerState()).toMatchObject({ boots: 0, execs: [] });
    } finally {
      await stubDatabaseSize(null);
    }
  }, 120_000);
});
