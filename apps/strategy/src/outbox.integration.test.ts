import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { queueSink, type OutboxEnvelope, type QueueProducer } from "@sigla/durable-work";

import {
  afterClose,
  call,
  createDeployable,
  publishCoverage,
  pushesFor,
  seedSampleArchive,
  server,
  START,
  WARM_BARS,
} from "../tests/testing/deploymentWorld";

// 策略推送曳光弹（SIG-122，ADR-0330 §2）：部署开仓的推送意图与状态变更同一事务入 outbox，由 StrategyOwner 的 alarm
//（`runAlarm` 合成「部署推进 + drainOutbox」）投进推送 Queue。真 DO + 真沙箱，行情与假时钟见 deploymentWorld。

/** 两个用例各用一个所有者 DO（tests/fakeServer.js 的会话），互不串数。 */
const A = { token: "a".repeat(43), owner: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
const B = { token: "b".repeat(43), owner: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
const C = { token: "c".repeat(43), owner: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" };
type Who = typeof A;
/** 启动后第一根开多。 */
const SOURCE = [
  `const warm = ${WARM_BARS};`,
  "const n = (typeof state.n === 'number' ? state.n : 0) + 1;",
  "state.n = n;",
  "if (n === warm + 1) strategy.entry('L', 'long', { qty: 50 });",
].join("\n");

const owner = (who: Who) => env.STRATEGY_OWNER.getByName(who.owner);
const alarmOf = (who: Who) =>
  runInDurableObject(owner(who), (_, state) => state.storage.getAlarm());
const outboxRows = (who: Who) =>
  runInDurableObject(owner(who), (_, state) =>
    state.storage.sql
      .exec<{ attempts: number; due_at: number; last_error: string | null }>(
        "SELECT attempts, due_at, last_error FROM outbox",
      )
      .toArray(),
  );

/** 推送 Queue 的替身：前 `failures` 次 `sendBatch` 抛错，之后收下。 */
function flakyQueue(failures: number): QueueProducer & { calls: number; received: unknown[] } {
  const queue = {
    calls: 0,
    received: [] as unknown[],
    sendBatch(messages: Iterable<{ body: unknown }>) {
      queue.calls += 1;
      if (queue.calls <= failures) return Promise.reject(new TypeError("queue unavailable"));
      for (const message of messages) queue.received.push(message.body);
      return Promise.resolve();
    },
  };
  return queue;
}

async function startDeployment(who: Who): Promise<string> {
  const { versionId, runConfigId } = await createDeployable(SOURCE, who.token);
  const started = await call<{ deployment?: { id: string } }>("POST", "/deployments", who.token, {
    versionId,
    runConfigId,
  });
  return started.json.deployment?.id ?? "";
}

beforeEach(async () => {
  await seedSampleArchive();
  for (const who of [A, B, C]) await server.setLastSeen(who.owner, new Date(START).toISOString());
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * 信封 `trace`（SIG-56）：没配 DSN 时 DO 不经 Sentry 包裹、为 null；配了（`SENTRY_REGRESSION=1`）时是 alarm 的 TraceCarrier。
 */
const OUTBOX_TRACE = expect.toSatisfy(
  (trace: unknown) =>
    trace === null ||
    /^[0-9a-f]{32}-[0-9a-f]{16}-[01]$/.test((trace as { sentryTrace?: string }).sentryTrace ?? ""),
) as unknown;

describe("策略推送经 outbox 投出", () => {
  it("开仓 → alarm 投进推送 Queue：信封带 id 与 trace，载荷是推送意图", async () => {
    const deploymentId = await startDeployment(A);
    vi.setSystemTime(afterClose(2));
    await publishCoverage(afterClose(2));
    expect(await runDurableObjectAlarm(owner(A))).toBe(true);

    await pushesFor(deploymentId, 1);
    const envelopes = (await (
      server as unknown as { pushedEnvelopes(): Promise<OutboxEnvelope[]> }
    ).pushedEnvelopes()) as OutboxEnvelope[];
    const mine = envelopes.filter(
      (envelope) => (envelope.payload as { deploymentId?: string }).deploymentId === deploymentId,
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      id: expect.any(String),
      topic: "strategy_push",
      trace: OUTBOX_TRACE,
      payload: { kind: "strategy", notice: "opened", userId: A.owner, coin: "BTC" },
    });
    expect(await outboxRows(A)).toEqual([]);
    // 投完 alarm 回到下一根收盘后。
    expect(await alarmOf(A)).toBe(afterClose(3));
  });

  it("Queue 前两次抛错：按退避重排、alarm 拨到 outbox 到期；第三次 alarm 投成功，只投一条", async () => {
    const deploymentId = await startDeployment(B);
    const queue = flakyQueue(2);
    await runInDurableObject(owner(B), (instance) => {
      Object.assign(instance, { outboxSinks: { strategy_push: queueSink(queue) } });
    });

    vi.setSystemTime(afterClose(2));
    await publishCoverage(afterClose(2));
    expect(await runDurableObjectAlarm(owner(B))).toBe(true);
    const [first] = await outboxRows(B);
    expect(first).toMatchObject({ attempts: 1, last_error: "TypeError" });
    // 退避到期早于下一根收盘：alarm 拨到 outbox 到期那一刻。
    expect(await alarmOf(B)).toBe(first?.due_at);

    vi.setSystemTime(afterClose(2) + 10_000);
    expect(await runDurableObjectAlarm(owner(B))).toBe(true);
    expect(await outboxRows(B)).toMatchObject([{ attempts: 2 }]);

    vi.setSystemTime(afterClose(2) + 20_000);
    expect(await runDurableObjectAlarm(owner(B))).toBe(true);
    expect(queue.calls).toBe(3);
    expect(queue.received).toHaveLength(1);
    expect(queue.received[0]).toMatchObject({
      topic: "strategy_push",
      trace: OUTBOX_TRACE,
      payload: { notice: "opened", deploymentId },
    });
    expect(await outboxRows(B)).toEqual([]);
    expect(await alarmOf(B)).toBe(afterClose(3));
  });

  it("alarm 投 outbox 等 sendBatch 时 startDeployment RPC 拨了 alarm：收尾不删它，新部署照常推进（SIG-52 review #1）", async () => {
    // 名下没有部署、outbox 里有一条到期行：部署推进回 null、drain 投完也回 null。
    await runInDurableObject(owner(C), async (instance, state) => {
      state.storage.sql.exec(
        `INSERT INTO outbox (id, topic, payload_json, created_at, due_at) VALUES ('row-1', 'strategy_push', '{}', ?, ?)`,
        START,
        START,
      );
      let deploymentId = "";
      const queue: QueueProducer = {
        async sendBatch() {
          // sendBatch 的 await 期间，新部署 RPC 进来调 scheduleAlarm()。
          deploymentId = await startDeployment(C);
        },
      };
      Object.assign(instance, {
        outboxSinks: { strategy_push: queueSink(queue) },
        startedDuringDrain: () => deploymentId,
      });
      await state.storage.setAlarm(START + 3_600_000);
    });

    expect(await runDurableObjectAlarm(owner(C))).toBe(true);

    const deploymentId = await runInDurableObject(owner(C), (instance) =>
      (instance as unknown as { startedDuringDrain(): string }).startedDuringDrain(),
    );
    expect(deploymentId).not.toBe("");
    expect(await outboxRows(C)).toEqual([]);
    // 新部署的下一次推进还挂着（旧实现收尾 deleteAlarm，部署永不推进）。
    const alarm = await alarmOf(C);
    expect(alarm).not.toBeNull();
    expect(alarm).toBeLessThanOrEqual(afterClose(1));
  });

  it("意图形状不合：只记日志跳过，不入表也不把同一事务的状态变更拖回滚；合法意图照常入表（SIG-52 review #10）", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const D = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const committed = await runInDurableObject(
      env.STRATEGY_OWNER.getByName(D),
      (instance, state) => {
        const notifier = (
          instance as unknown as {
            deploymentNotifier(): { notify(notices: readonly Record<string, unknown>[]): void };
          }
        ).deploymentNotifier();
        const notice = (deploymentId: string) => ({
          kind: "opened",
          deploymentId,
          coin: "BTC",
          scriptName: "s",
          time: START,
        });
        state.storage.transactionSync(() => {
          state.storage.sql.exec("CREATE TABLE probe (n INTEGER)");
          state.storage.sql.exec("INSERT INTO probe (n) VALUES (1)");
          // 第一条 deploymentId 不是 uuid：契约校验（enqueue 里唯一一次）不过。
          notifier.notify([notice("not-a-uuid"), notice("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee")]);
        });
        return {
          probe: state.storage.sql.exec("SELECT n FROM probe").toArray(),
          outbox: state.storage.sql
            .exec<{ payload_json: string }>("SELECT payload_json FROM outbox")
            .toArray()
            .map((row) => (JSON.parse(row.payload_json) as { deploymentId: string }).deploymentId),
        };
      },
    );
    expect(committed.probe).toEqual([{ n: 1 }]);
    expect(committed.outbox).toEqual(["eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("strategy_push_intent_invalid"));
    warn.mockRestore();
  });
});
