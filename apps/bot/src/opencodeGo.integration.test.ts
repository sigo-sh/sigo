// OpenCode Go 订阅套餐（ADR-0287，SIGLA-2337）：连接验活、Run 占套餐额度、额度用完只让这一次 Run 失败（槽不暂停、不回落托管）。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type Run } from "@sigla/bot/server";
import { FAKE_GO_ALLOWANCE, fakeApiKey } from "@sigla/model-access/testing";

import { disconnectCredentials } from "../tests/testing/credentialKit";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";
import { ROUTINE_FIRE_CALLBACK } from "./owner/routineAlarms";

const ORIGIN = "https://bot.testnet.sigla.pro";
const ALICE = { token: "a".repeat(43), userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
const LOCAL_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(42)))}`;
const SCHEDULE = { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "Europe/Berlin" };

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${ALICE.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

function ownerStub() {
  return env.BOT_OWNER.getByName(ALICE.userId) as unknown as DurableObjectStub<BotOwner>;
}

async function connectGo(scenario: "ok" | "invalid" = "ok") {
  return call("/credentials", {
    method: "POST",
    body: { provider: "opencode_go", apiKey: fakeApiKey("opencode_go", scenario) },
  });
}

async function createBot() {
  const response = await call("/bots", { method: "POST", body: { name: "Planner" } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

async function createRoutine(botId: string, task: string) {
  const response = await call(`/bots/${botId}/routines`, {
    method: "POST",
    body: { name: "Brief", task, trigger: SCHEDULE, modelSlot: "chat" },
  });
  expect(response.status).toBe(201);
  return (await response.json<{ routine: { routineId: string } }>()).routine.routineId;
}

function runsOf(routineId: string): Promise<Run[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByRoutine(routineId, 50),
  );
}

async function settledRun(routineId: string): Promise<Run> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const [run] = await runsOf(routineId);
    if (run && run.status !== "running") return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}

async function fire(routineId: string) {
  const due = new Date(Date.now() - 1000).toISOString();
  await runInDurableObject(ownerStub(), (_i, state) => {
    const [job] = state.storage.sql
      .exec<{ id: string; payload: string }>(
        "SELECT id, payload FROM cf_agents_jobs WHERE fn = ?",
        ROUTINE_FIRE_CALLBACK,
      )
      .toArray()
      .filter((row) => row.payload.includes(routineId));
    if (job === undefined) throw new Error("routine has no schedule");
    const payload = JSON.parse(job.payload) as { payload: Record<string, unknown> };
    payload.payload["fireAt"] = due;
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ?, payload = ? WHERE id = ?",
      Date.parse(due),
      JSON.stringify(payload),
      job.id,
    );
    state.storage.sql.exec(
      "UPDATE routine_routines SET next_fire_at = ? WHERE routine_id = ?",
      due,
      routineId,
    );
  });
  await runDurableObjectAlarm(ownerStub());
}

beforeAll(async () => {
  const binding = env.CREDENTIAL_KEK as unknown as Record<
    string,
    () => Promise<{ create(value: string): Promise<string> }>
  >;
  const admin = await binding["SecretsStoreSecret::admin_api"]!();
  await admin.create(LOCAL_KEK).catch(() => undefined);
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
});

afterEach(async () => {
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  await disconnectCredentials(call);
});

describe("连接 OpenCode Go", () => {
  it("验活带 session 头通过：存下凭证，对话槽缺省 deepseek-v4-pro、巡检槽同对话槽", async () => {
    const response = await connectGo();
    expect(response.status).toBe(201);
    const { credential } = await response.json<{
      credential: { provider: string; status: string };
    }>();
    expect(credential).toMatchObject({ provider: "opencode_go", status: "ok" });
    const slots = await (
      await call("/model-slots")
    ).json<{
      slots: { chat: { modelId: string }; check: { modelId: string } };
    }>();
    expect(slots.slots.chat.modelId).toBe("deepseek-v4-pro");
    expect(slots.slots.check.modelId).toBe("deepseek-v4-pro");
  });

  it("假 key → 422 INVALID_KEY，不落凭证", async () => {
    const response = await connectGo("invalid");
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "INVALID_KEY" });
  });
});

describe("订阅套餐上的 Run", () => {
  it("记「占套餐额度」（各步 usage.raw.opencode.allowance 之和），不记约花费；用量页单独汇总", async () => {
    expect((await connectGo()).status).toBe(201);
    const routineId = await createRoutine(await createBot(), "brief me");
    await fire(routineId);
    const run = await settledRun(routineId);
    expect(run).toMatchObject({
      status: "succeeded",
      modelAccess: "byok",
      provider: "opencode_go",
      modelOrigin: "preset",
      costEstimateUsd: null,
    });
    expect(Number(run.planAllowanceUsd)).toBeCloseTo(FAKE_GO_ALLOWANCE, 10);

    const usage = await (
      await call("/usage")
    ).json<{
      totals: {
        costEstimateUsd: string;
        unpricedRuns: number;
        planRuns: number;
        planAllowanceUsd: string;
      };
    }>();
    expect(usage.totals).toMatchObject({ costEstimateUsd: "0", unpricedRuns: 0, planRuns: 1 });
    expect(Number(usage.totals.planAllowanceUsd)).toBeCloseTo(FAKE_GO_ALLOWANCE, 10);
  });

  it("额度用完（429）：这一次 Run 记 plan_limit_reached，凭证仍 ok、槽不暂停、不回落托管", async () => {
    const created = await connectGo();
    const { credential } = await created.json<{ credential: { id: string } }>();
    const routineId = await createRoutine(await createBot(), "[fail:planlimit] brief me");
    await fire(routineId);
    const run = await settledRun(routineId);
    expect(run).toMatchObject({
      status: "failed",
      failureReason: "plan_limit_reached",
      modelAccess: "byok",
    });

    const listed = await (
      await call("/credentials")
    ).json<{
      credentials: { id: string; status: string }[];
    }>();
    expect(listed.credentials.find((item) => item.id === credential.id)?.status).toBe("ok");
    const me = await (
      await call("/me")
    ).json<{
      owner: { keyFailures: unknown[] | null; modelAccess?: string };
    }>();
    expect(me.owner.keyFailures).toEqual([]);
  });
});
