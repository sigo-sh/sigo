// 所有者状态（SIGLA-1664）× workerd：停用 / 恢复撤挂 schedule、恢复后首检只定基线、恢复超上限拒绝；休眠判定与唤醒；
// 全局 paused；非活跃不检索不耗配额；连接期间全局暂停即断开。硬删两条路径见 ownerPurge.integration.test.ts。
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { BOT_WS_CLOSE } from "@sigla/bot/server";

import { disconnectCredentials } from "../tests/testing/credentialKit";
import { kernelOf } from "../tests/testing/ownerKernel";
import {
  BOB,
  call,
  Client,
  connectModel,
  createBot,
  createRoutine,
  DAILY,
  DAY,
  fastForwardCheck,
  fastForwardLifecycle,
  installKek,
  intentsWhere,
  jobs,
  openAccess,
  owner,
  ownerStub,
  patchOwner,
  pushedIntents,
  runsOfRoutine,
  setBotSubscriptions,
  settledRuns,
} from "../tests/testing/ownerKit";
import { createOwnerStores } from "./owner/ownerStores";
import {
  CHECK_TICK_CALLBACK,
  LIFECYCLE_TICK_CALLBACK,
  ROUTINE_FIRE_CALLBACK,
} from "./owner/routineAlarms";

const clients: Client[] = [];
async function open(bot: string): Promise<Client> {
  const client = await Client.open(bot);
  if (typeof client === "number") throw new Error(`ws upgrade failed: ${String(client)}`);
  clients.push(client);
  return client;
}

beforeAll(installKek);
beforeEach(openAccess);

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  await openAccess();
  await call("/owner/resume", { method: "POST" });
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  await disconnectCredentials(call);
});

describe("停用 / 恢复（HTTP）", () => {
  it("停用撤掉全部 schedule（节拍 + 定时）；恢复重挂 → 首检只定基线（已成立也不算命中）→ 再下一检命中", async () => {
    await connectModel();
    const botId = await createBot();
    const condition = await createRoutine(botId);
    const scheduled = await createRoutine(botId, DAILY);
    expect(await jobs(CHECK_TICK_CALLBACK)).toHaveLength(1);
    expect(await jobs(ROUTINE_FIRE_CALLBACK)).toHaveLength(1);

    const stopped = await call("/owner/stop", { method: "POST" });
    expect(stopped.status).toBe(200);
    const { owner: view } = await stopped.json<{ owner: { status: string; purgeAt: string } }>();
    expect(view.status).toBe("stopped");
    expect(Date.parse(view.purgeAt) - Date.now()).toBeGreaterThan(179 * DAY);
    expect(await jobs(CHECK_TICK_CALLBACK)).toEqual([]);
    expect(await jobs(ROUTINE_FIRE_CALLBACK)).toEqual([]);
    expect(await jobs(LIFECYCLE_TICK_CALLBACK)).toHaveLength(1);
    const detail = await (
      await call(`/bots/${botId}/routines/${scheduled}`)
    ).json<{ routine: { enabled: boolean; nextFireAt: string | null } }>();
    expect(detail.routine).toMatchObject({ enabled: true, nextFireAt: null });
    // 停用期间连上不自动恢复（那是休眠）。
    expect(await (await call("/me")).json()).toMatchObject({ owner: { status: "stopped" } });

    const resumed = await call("/owner/resume", { method: "POST" });
    expect(await resumed.json()).toMatchObject({ owner: { status: "active", purgeAt: null } });
    expect(await jobs(CHECK_TICK_CALLBACK)).toHaveLength(1);
    expect(await jobs(ROUTINE_FIRE_CALLBACK)).toHaveLength(1);

    await fastForwardCheck();
    expect(await runsOfRoutine(condition)).toEqual([]);
    await fastForwardCheck();
    const [run] = await settledRuns(condition);
    expect(run).toMatchObject({
      source: "routine",
      hits: [expect.objectContaining({ kind: "margin_ratio" })],
    });
  });

  it("恢复时开着的 Routine（跨 bot 合计）超上限 → 409 + 需关闭数，状态不变", async () => {
    const first = await createBot();
    const second = await createBot();
    await createRoutine(first);
    await createRoutine(first);
    await createRoutine(second);
    await call("/owner/stop", { method: "POST" });
    await env.BOT_CONFIG.put("quota", JSON.stringify({ v: 1, maxActiveRoutines: 1 }));

    const rejected = await call("/owner/resume", { method: "POST" });
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toEqual({ error: "ACTIVE_ROUTINE_LIMIT", mustDisable: 2 });
    expect((await owner())?.status).toBe("stopped");
    expect(await jobs(CHECK_TICK_CALLBACK)).toEqual([]);
  });

  it("暂停 → 503，不碰状态", async () => {
    await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: true }));
    expect((await call("/owner/stop", { method: "POST" })).status).toBe(503);
    expect((await call("/owner/resume", { method: "POST" })).status).toBe(503);
  });
});

describe("休眠（生命周期节拍）", () => {
  it("30 天没连上 → 休眠、撤 schedule、投 owner_dormant；带会话连上（/me）即唤醒 + 重挂 + 基线", async () => {
    await call("/me");
    const botId = await createBot();
    const condition = await createRoutine(botId);
    await runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage).conditionStates.save({
        routineId: condition,
        idx: 0,
        armed: false,
        baselinePending: false,
        snapshot: null,
      }),
    );
    await patchOwner("last_connected_at = ?", new Date(Date.now() - 31 * DAY).toISOString());

    await fastForwardLifecycle();
    const dormant = await owner();
    expect(dormant).toMatchObject({ status: "dormant" });
    expect(Date.parse(dormant!.purgeAt!) - Date.now()).toBeGreaterThan(179 * DAY);
    expect(await jobs(CHECK_TICK_CALLBACK)).toEqual([]);
    const [notice] = await intentsWhere(
      (intent) =>
        intent.template.key === "owner_dormant" &&
        intent.intentId.includes(String(Date.parse(dormant!.statusChangedAt))),
    );
    expect(notice).toMatchObject({ thread: null, template: { key: "owner_dormant" } });

    expect(await (await call("/me")).json()).toMatchObject({
      owner: { status: "active", purgeAt: null },
    });
    expect(await jobs(CHECK_TICK_CALLBACK)).toHaveLength(1);
    const states = await runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage).conditionStates.listByRoutine(condition),
    );
    expect(states).toEqual([expect.objectContaining({ armed: true, baselinePending: true })]);
  });

  it("7 天没连上：零推送订阅 → 休眠且不投通知；有订阅 / 订阅数读不到 → 仍活跃", async () => {
    await call("/me");
    for (const [subscriptions, expected] of [
      [2, "active"],
      [-1, "active"],
      [0, "dormant"],
    ] as const) {
      await setBotSubscriptions(subscriptions);
      await patchOwner("last_connected_at = ?", new Date(Date.now() - 8 * DAY).toISOString());
      const before = (await pushedIntents()).length;
      await fastForwardLifecycle();
      expect((await owner())?.status).toBe(expected);
      expect((await pushedIntents()).length).toBe(before);
    }
    await call("/me");
  });
});

describe("生命周期节拍先排后干（ADR-0330 §2）", () => {
  it("readBotAccess 抛错：这一拍的回调之后 schedule 表里仍有下一拍（一天后）", async () => {
    await call("/me");
    expect(await jobs(LIFECYCLE_TICK_CALLBACK)).toHaveLength(1);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await runInDurableObject(ownerStub(), (instance) => {
      const { env: ownerEnv } = kernelOf(instance) as unknown as {
        env: { BOT_CONFIG: KVNamespace };
      };
      vi.spyOn(ownerEnv.BOT_CONFIG, "get").mockRejectedValue(new Error("kv down"));
    });
    try {
      await fastForwardLifecycle();
    } finally {
      await runInDurableObject(ownerStub(), () => vi.restoreAllMocks());
    }

    const next = await jobs(LIFECYCLE_TICK_CALLBACK);
    expect(next).toHaveLength(1);
    // 排在回调开头：一天后（schedule 的 time 是秒）。
    expect(next[0]!.time * 1000 - Date.now()).toBeGreaterThan(23 * 3_600_000);
    expect(errors.mock.calls.map((call) => String(call[0]))).toContainEqual(
      expect.stringContaining('"event":"bot_config_read_failed"'),
    );
  });

  it("干活那一步（owners.runTick）抛错：只记 errorClass，下一拍照在", async () => {
    await call("/me");
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await runInDurableObject(ownerStub(), (instance) => {
      const { owners } = kernelOf(instance) as unknown as {
        owners: { runTick(access: string): Promise<unknown> };
      };
      vi.spyOn(owners, "runTick").mockRejectedValue(new RangeError("secret detail"));
    });
    try {
      await fastForwardLifecycle();
    } finally {
      await runInDurableObject(ownerStub(), () => vi.restoreAllMocks());
    }

    const next = await jobs(LIFECYCLE_TICK_CALLBACK);
    expect(next).toHaveLength(1);
    expect(next[0]!.time * 1000 - Date.now()).toBeGreaterThan(23 * 3_600_000);
    const line = errors.mock.calls
      .map((call) => String(call[0]))
      .find((text) => text.includes('"event":"lifecycle_step_failed"'));
    expect(line).toContain('"step":"owner_tick"');
    expect(line).toContain('"errorClass":"RangeError"');
    expect(line).not.toContain("secret detail");
  });
});

describe("全局 paused（KV）", () => {
  it("paused：/me 回 paused、WS 拒绝升级、节拍到点跳过不跑；改回 false 无需发版即恢复", async () => {
    await connectModel();
    const botId = await createBot();
    const condition = await createRoutine(botId);
    await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: true }));

    expect(await (await call("/me")).json()).toEqual({ status: "paused" });
    expect(await Client.open(botId)).toBe(503);
    await fastForwardCheck();
    await fastForwardCheck();
    expect(await runsOfRoutine(condition)).toEqual([]);
    expect((await call(`/bots/${botId}/routines/${condition}`)).status).toBe(503);

    await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
    expect(await (await call("/me")).json()).toMatchObject({ status: "ok" });
    await fastForwardCheck();
    await fastForwardCheck();
    expect(await settledRuns(condition)).toHaveLength(1);
  });
});

describe("所有者 DO 存储告警线（SIGLA-2207，ADR-0258 §6）", () => {
  /** 把 DO 的 SQLite 撑到阈值以上（插一个 2 MB blob）。 */
  async function fillStorage(): Promise<void> {
    await runInDurableObject(ownerStub(), (_i, state) => {
      state.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS storage_fill (id INTEGER PRIMARY KEY, blob BLOB)",
      );
      state.storage.sql.exec(
        "INSERT INTO storage_fill (blob) VALUES (?)",
        new ArrayBuffer(2 * 1024 * 1024),
      );
    });
  }

  function storageWarns(spy: { mock: { calls: unknown[][] } }): string[] {
    return spy.mock.calls
      .map((call) => String(call[0]))
      .filter(
        (line) =>
          line.includes('"event":"owner_storage_warn"') ||
          line.includes('"event": "owner_storage_warn"'),
      );
  }

  it("超线只告警不拦截，同一 UTC 日只告警一条；没超不告警", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      // 先建所有者（/me 起 DO 并挂上生命周期节拍）。
      expect((await call("/me")).status).toBe(200);
      // 缺省 2 GB：远没到，不告警。
      await fastForwardLifecycle();
      expect(storageWarns(warn)).toEqual([]);

      await env.BOT_CONFIG.put("computer", JSON.stringify({ v: 1, ownerStorageWarnMb: 1 }));
      await fillStorage();
      warn.mockClear();
      await fastForwardLifecycle();
      const lines = storageWarns(warn);
      expect(lines).toHaveLength(1);
      const event = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
      expect(event).toMatchObject({ event: "owner_storage_warn", user_id: BOB.userId });
      expect(typeof event["storageBytes"]).toBe("number");
      expect(event["thresholdBytes"]).toBe(1024 * 1024);

      // 同一天不重复告警；告警不影响所有者状态（照样 active）。
      warn.mockClear();
      await fastForwardLifecycle();
      expect(storageWarns(warn)).toEqual([]);
      expect(await owner()).toMatchObject({ status: "active" });
    } finally {
      warn.mockRestore();
      await env.BOT_CONFIG.delete("computer");
    }
  });
});

describe("非活跃不检索、不耗配额；连接期间失去入口即断开", () => {
  const SEARCH = `[tool:web_search@${JSON.stringify({ query: "hyperliquid news", mode: "news" })}]`;
  const searchCount = () =>
    runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage).quota.get(new Date().toISOString().slice(0, 10), "search"),
    );

  it("停用期间聊天照常，但检索 tool 不可调、quota_counters 不增", async () => {
    await connectModel();
    const botId = await createBot();
    const client = await open(botId);
    const before = await searchCount();
    await call("/owner/stop", { method: "POST" });

    client.send("r1", `news? ${SEARCH}`);
    await client.done("r1");
    expect(await searchCount()).toBe(before);
    const runs = await runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage).runs.listByBot(botId, 5),
    );
    expect(runs[0]).toMatchObject({ source: "user", searchCount: 0, readUntrusted: false });
  });

  it.each([
    [
      "全局暂停",
      () => env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: true })),
      "paused",
    ],
  ])(
    "%s：下一条消息不提交、不检索不耗配额、以 accessRevoked 断开；/me 回对应态",
    async (_label, revoke, status) => {
      await connectModel();
      const botId = await createBot();
      const client = await open(botId);
      const before = await searchCount();
      await revoke();
      client.send("r1", `hello ${SEARCH}`);
      await client.until(() => client.closed);
      expect(client.closed?.code).toBe(BOT_WS_CLOSE.accessRevoked);
      expect(await (await call("/me")).json()).toMatchObject({ status });
      await openAccess();
      const runs = await runInDurableObject(ownerStub(), (_i, state) =>
        createOwnerStores(state.storage).runs.listByBot(botId, 5),
      );
      expect(runs).toEqual([]);
      expect(await searchCount()).toBe(before);
    },
  );
});
