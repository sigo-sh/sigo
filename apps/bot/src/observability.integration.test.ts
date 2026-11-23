// 用量与可观测（SIGLA-1665）× workerd：`GET /usage` 从 `runs` 现聚合（按日 × bot、花费十进制求和）、窗口校验；只读本所有者、
// 没有读别人数据的入口；Run 失败的结构化日志只有归一后的失败原因——provider 错误体（替身照真 provider 回显整把 key）与 key
// 明文不进日志。快进时钟同 routine.integration.test.ts，provider / HL 出站落替身。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { type Run } from "@sigla/bot/server";
import { fakeApiKey } from "@sigla/model-access/testing";

import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";
import { ROUTINE_FIRE_CALLBACK } from "./owner/routineAlarms";

const ORIGIN = "https://bot.testnet.sigla.pro";
const ALICE = { token: "a".repeat(43), userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
const BOB = { token: "b".repeat(43), userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
const LOCAL_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(42)))}`;
const SCHEDULE = { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "Asia/Shanghai" };

type Account = typeof ALICE;

function call(account: Account, path: string, init: { method?: string; body?: unknown } = {}) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${account.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

function ownerStub(account: Account) {
  return env.BOT_OWNER.getByName(account.userId) as unknown as DurableObjectStub<BotOwner>;
}

async function connectModel(account: Account) {
  const response = await call(account, "/credentials", {
    method: "POST",
    body: {
      provider: "deepseek",
      apiKey: fakeApiKey("deepseek", "ok"),
    },
  });
  // 同一所有者跨用例复用：已连过回 409
  expect([201, 409]).toContain(response.status);
}

async function botWithRoutine(account: Account, name: string, task: string) {
  const bot = await call(account, "/bots", { method: "POST", body: { name } });
  expect(bot.status).toBe(201);
  const { botId } = (await bot.json<{ bot: { botId: string } }>()).bot;
  const routine = await call(account, `/bots/${botId}/routines`, {
    method: "POST",
    body: { name: "Brief", task, trigger: SCHEDULE },
  });
  expect(routine.status).toBe(201);
  const { routineId } = (await routine.json<{ routine: { routineId: string } }>()).routine;
  return { botId, routineId };
}

/** 把该 Routine 的 schedule 拨到刚到期、跑 alarm，等 Run 收尾。 */
async function fireAndSettle(account: Account, routineId: string): Promise<Run> {
  await runInDurableObject(ownerStub(account), (_i, state) => {
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ? WHERE fn = ? AND payload LIKE ?",
      Date.now() - 1000,
      ROUTINE_FIRE_CALLBACK,
      `%${routineId}%`,
    );
  });
  await runDurableObjectAlarm(ownerStub(account));
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const [run] = await runInDurableObject(ownerStub(account), (_i, state) =>
      createOwnerStores(state.storage).runs.listByRoutine(routineId, 1),
    );
    if (run !== undefined && run.status !== "running") return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}

interface UsageBody {
  from: string;
  to: string;
  buckets: {
    day: string;
    botId: string;
    botName: string;
    runs: number;
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    costEstimateUsd: string;
    unpricedRuns: number;
    compactions: number;
    unpricedCompactions: number;
    planRuns: number;
    planAllowanceUsd: string;
  }[];
  totals: { runs: number; inputTokens: number; costEstimateUsd: string; unpricedRuns: number };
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

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /usage", () => {
  it("按日 × bot 聚合 runs 的 token 与约花费（带 bot 名），缺省窗口 = 含今天的近 7 个 UTC 日", async () => {
    await connectModel(ALICE);
    const { botId, routineId } = await botWithRoutine(ALICE, "Briefer", "morning brief");
    const run = await fireAndSettle(ALICE, routineId);
    expect(run.status).toBe("succeeded");
    expect(run.inputTokens).toBeGreaterThan(0);

    const response = await call(ALICE, "/usage");
    expect(response.status).toBe(200);
    const usage = await response.json<UsageBody>();
    const today = new Date().toISOString().slice(0, 10);
    expect(usage.to).toBe(today);
    expect(usage.buckets).toEqual([
      {
        day: today,
        botId,
        botName: "Briefer",
        runs: 1,
        inputTokens: run.inputTokens,
        outputTokens: run.outputTokens,
        cachedTokens: run.cachedTokens,
        costEstimateUsd: run.costEstimateUsd,
        unpricedRuns: 0,
        compactions: 0,
        unpricedCompactions: 0,
        planRuns: 0,
        planAllowanceUsd: "0",
      },
    ]);
    expect(usage.totals).toMatchObject({ runs: 1, costEstimateUsd: run.costEstimateUsd });
    // 窗口外的日子不计。
    const before = await call(ALICE, "/usage?from=2026-01-01&to=2026-01-07");
    expect((await before.json<UsageBody>()).totals.runs).toBe(0);
  });

  it("窗口非法回 400（日格式 / 倒序 / 超过 90 天），非 GET 回 405", async () => {
    expect(await (await call(ALICE, "/usage?from=2026-13-01")).json()).toEqual({
      error: "INVALID_DAY",
    });
    expect((await call(ALICE, "/usage?from=2026-10-25&to=2026-10-01")).status).toBe(400);
    expect(await (await call(ALICE, "/usage?from=2026-01-01&to=2026-10-01")).json()).toEqual({
      error: "RANGE_TOO_LONG",
    });
    expect((await call(ALICE, "/usage", { method: "POST" })).status).toBe(405);
  });

  it("没有读别人数据的后门：用量只看会话所属所有者，路径 / 参数指向别人一律无效", async () => {
    await connectModel(ALICE);
    const { botId, routineId } = await botWithRoutine(ALICE, "Private", "morning brief");
    await fireAndSettle(ALICE, routineId);

    // 带上别人的 user_id / botId 当参数：契约入参严格，未知参数直接 400（SIG-228）；不带时读的是 BOB 自己（空）。
    expect((await call(BOB, `/usage?userId=${ALICE.userId}&botId=${botId}`)).status).toBe(400);
    const bob = await call(BOB, "/usage");
    expect(bob.status).toBe(200);
    expect((await bob.json<UsageBody>()).totals.runs).toBe(0);
    // 别人的 bot 的运行详情 / Routine：404，与不存在不可区分。
    expect((await call(BOB, `/bots/${botId}/runs`)).status).toBe(404);
    expect((await call(BOB, `/bots/${botId}/routines/${routineId}`)).status).toBe(404);
    // 不存在按所有者取数据的端点。
    for (const path of [
      `/usage/${ALICE.userId}`,
      `/owner/${ALICE.userId}/usage`,
      `/runs/${routineId}`,
    ]) {
      expect((await call(BOB, path)).status).toBe(404);
    }
    // 没有会话：401。
    const anonymous = await exports.default.fetch(new Request(`${ORIGIN}/v1/usage`));
    expect(anonymous.status).toBe(401);
  });
});

describe("结构化日志与脱敏", () => {
  it("Run 失败记 run_failed / credential_status_changed，只有错误码；provider 回显的 key 明文不进日志", async () => {
    const lines: string[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(" "));
      });
    }
    await connectModel(BOB);
    const { routineId } = await botWithRoutine(BOB, "Leaky", "summarize [fail:invalid]");
    const run = await fireAndSettle(BOB, routineId);
    expect(run).toMatchObject({ status: "failed", failureReason: "invalid_key" });

    const events = lines.flatMap((line) => {
      try {
        return [JSON.parse(line) as Record<string, unknown>];
      } catch {
        return [];
      }
    });
    expect(events).toContainEqual(
      expect.objectContaining({
        event: "run_failed",
        run_id: run.runId,
        failure_reason: "invalid_key",
        source: "routine",
        provider: "deepseek",
        user_id: BOB.userId,
      }),
    );
    expect(events).toContainEqual(
      expect.objectContaining({ event: "credential_status_changed", status: "invalid_key" }),
    );
    const log = lines.join("\n");
    // 出口条件「Workers Logs 里 key 明文 0 次」的同一把尺子。
    expect(log).not.toMatch(/sk-/);
    expect(log).not.toMatch(/sk-ant-|sk-or-/);
    expect(log).not.toContain("Incorrect API key");
    // master 地址同样不进日志。
    expect(log).not.toContain("0x" + "b".repeat(40));
  });

  it("成功 Run 以宣布句收尾、最后一步没调 tool：照常 succeeded，只记 run_announced_without_action（不带回复内容）", async () => {
    const lines: string[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(" "));
      });
    }
    // BOB 的凭证已被上一条用例打成 invalid_key（同文件共用 DO），这里用 ALICE（用量用例在前，不受影响）
    await connectModel(ALICE);
    // 替身回声最后一条用户消息：「Echo: Let me check your open positions.」
    const announced = await botWithRoutine(ALICE, "Announcer", "Let me check your open positions.");
    const run = await fireAndSettle(ALICE, announced.routineId);
    expect(run).toMatchObject({ status: "succeeded" });

    const events = lines.flatMap((line) => {
      try {
        return [JSON.parse(line) as Record<string, unknown>];
      } catch {
        return [];
      }
    });
    const hits = events.filter((event) => event["event"] === "run_announced_without_action");
    expect(hits).toEqual([
      expect.objectContaining({
        run_id: run.runId,
        source: "routine",
        provider: "deepseek",
        user_id: ALICE.userId,
      }),
    ]);
    expect(lines.join("\n")).not.toContain("open positions");
  });
});
