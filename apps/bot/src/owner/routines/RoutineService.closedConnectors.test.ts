import { describe, expect, it } from "vitest";

import { TriggerSchema, type ProposalOrigin } from "@sigla/routines/server";

import { SCHEDULE, seedBot } from "../../../tests/testing/ownerStoresHarness";
import {
  connect,
  form,
  harness,
  instantiateTemplate,
  LIMITS,
} from "../../../tests/testing/routineServiceHarness";
import { FromTemplateRequestSchema } from "../templateInstantiation";

// SIG-21：发布闸关着的 connector 由每个公开入口自己现读（async port、一次调用读一次），不靠调用方先把同步缓存预热。
// 假 port 计数、延迟 resolve；闸关着的是 gmail，引用 Gmail 连接的条件随之「不可用」。

const ORIGIN: ProposalOrigin = { sourceRunId: null, reasonCodes: [], intent: null };
const CONNECTION_ID = "0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f";

/** 计数的假 port：每次调用 +1，下一个宏任务才 resolve 当前 `closed`（没 await 就拿不到）。 */
function gatePort(initial: readonly string[]) {
  const port = {
    calls: 0,
    closed: new Set(initial) as ReadonlySet<string>,
    read: async (): Promise<ReadonlySet<string>> => {
      port.calls += 1;
      const closed = port.closed;
      await new Promise((resolve) => setTimeout(resolve, 0));
      return closed;
    },
  };
  return port;
}

function emailTrigger() {
  return TriggerSchema.parse({
    type: "condition",
    v: 1,
    intervalMin: 5,
    conditions: [
      {
        kind: "email_received",
        v: 1,
        connectionId: CONNECTION_ID,
        senders: ["binance.com"],
        requireDkimAligned: true,
        inboxOnly: true,
      },
    ],
  });
}

/** 一个 bot + 一条授予给它的 Gmail 连接；闸缺省开着（`port.closed` 空），用例里再关。 */
function setup() {
  const port = gatePort([]);
  const h = harness(undefined, undefined, undefined, port.read);
  const bot = seedBot(h.repos);
  h.repos.connections.create({
    connectionId: CONNECTION_ID,
    connectorId: "gmail",
    alias: "gmail",
    externalAccount: "me@example.com",
    externalSubject: "sub-1",
    scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
  });
  h.repos.connections.setGrants([{ connectionId: CONNECTION_ID, botId: bot.botId, level: "read" }]);
  /** 闸关 gmail、计数清零后跑一次入口，回结果与这次的 port 调用数。 */
  const closedRun = async <T>(entry: () => Promise<T>) => {
    port.closed = new Set(["gmail"]);
    port.calls = 0;
    const result = await entry();
    return { result, calls: port.calls };
  };
  return { ...h, bot, port, closedRun };
}

/** 闸开着时建一条引用 Gmail 连接的条件 Routine。 */
async function emailRoutine(t: ReturnType<typeof setup>): Promise<string> {
  const created = await t.service.create(t.bot.botId, form({ trigger: emailTrigger() }), LIMITS);
  if (created === null || !created.ok) throw new Error("not created");
  expect(created.routine.blocker).toBeNull();
  return created.routine.routineId;
}

describe("RoutineService：发布闸现读（SIG-21）", () => {
  it("list：读一次 port，闸关 gmail → 视图 blocker = connection", async () => {
    const t = setup();
    await emailRoutine(t);
    const { result, calls } = await t.closedRun(() => t.service.list(t.bot.botId));
    expect(calls).toBe(1);
    expect(result?.map((routine) => routine.blocker)).toEqual(["connection"]);
  });

  it("detail：读一次 port，闸关 gmail → 视图 blocker = connection", async () => {
    const t = setup();
    const id = await emailRoutine(t);
    const { result, calls } = await t.closedRun(() => t.service.detail(t.bot.botId, id));
    expect(calls).toBe(1);
    expect(result?.routine.blocker).toBe("connection");
  });

  it("create：读一次 port，闸关 gmail → connection_unavailable", async () => {
    const t = setup();
    const { result, calls } = await t.closedRun(() =>
      t.service.create(t.bot.botId, form({ trigger: emailTrigger() }), LIMITS),
    );
    expect(calls).toBe(1);
    expect(result).toEqual({ ok: false, error: "connection_unavailable" });
  });

  it("update：读一次 port；新写 gmail 条件 → connection_unavailable，改名回执的视图 blocker = connection", async () => {
    const t = setup();
    const scheduled = await t.service.create(t.bot.botId, form(), LIMITS);
    if (scheduled === null || !scheduled.ok) throw new Error("not created");
    const rewrite = await t.closedRun(() =>
      t.service.update(
        t.bot.botId,
        scheduled.routine.routineId,
        { trigger: emailTrigger() },
        LIMITS,
      ),
    );
    expect(rewrite.calls).toBe(1);
    expect(rewrite.result).toEqual({ ok: false, error: "connection_unavailable" });

    t.port.closed = new Set();
    const id = await emailRoutine(t);
    const rename = await t.closedRun(() =>
      t.service.update(t.bot.botId, id, { name: "Renamed" }, LIMITS),
    );
    expect(rename.calls).toBe(1);
    expect(rename.result).toMatchObject({ ok: true, routine: { blocker: "connection" } });
  });

  it("applyProposal：读一次 port（HL 触发器不受闸影响，照建）", async () => {
    const t = setup();
    const { result, calls } = await t.closedRun(() =>
      t.service.applyProposal(
        t.bot.botId,
        { name: "Brief", task: "Summarize", trigger: SCHEDULE, modelSlot: "chat" },
        LIMITS,
        ORIGIN,
      ),
    );
    expect(calls).toBe(1);
    expect(result).toMatchObject({ ok: true });
  });

  it("applyEditedProposal：读一次 port，改成 gmail 条件、闸关 → 拒绝回执 connection_unavailable（不抛）", async () => {
    const t = setup();
    const edited = { name: "Mail", task: "Check", trigger: emailTrigger(), modelSlot: "chat" };
    const { result, calls } = await t.closedRun(() =>
      t.service.applyEditedProposal(t.bot.botId, edited, LIMITS, ORIGIN),
    );
    expect(calls).toBe(1);
    expect(result).toMatchObject({ ok: false, error: "connection_unavailable" });
    expect(t.repos.routines.listByBot(t.bot.botId)).toEqual([]);

    // 闸开着：同一份改后表单照建
    t.port.closed = new Set();
    expect(await t.service.applyEditedProposal(t.bot.botId, edited, LIMITS, ORIGIN)).toMatchObject({
      ok: true,
    });
  });

  it("applyUpdateProposal：读一次 port", async () => {
    const t = setup();
    const created = await t.service.create(t.bot.botId, form(), LIMITS);
    if (created === null || !created.ok) throw new Error("not created");
    const current = t.repos.routines.get(created.routine.routineId)!;
    const intent = {
      routineId: current.routineId,
      name: current.name,
      before: { task: current.task, trigger: current.trigger },
      after: { task: "Summarize the market twice", trigger: SCHEDULE },
    };
    const { result, calls } = await t.closedRun(() =>
      t.service.applyUpdateProposal(t.bot.botId, intent, LIMITS, ORIGIN),
    );
    expect(calls).toBe(1);
    expect(result).toMatchObject({ ok: true });
  });

  it("instantiateTemplate：读一次 port", async () => {
    const t = setup();
    connect(t.repos);
    const { result, calls } = await t.closedRun(() =>
      instantiateTemplate(
        t.service,
        FromTemplateRequestSchema.parse({ templateKey: "morning_brief", timeZone: "UTC" }),
        LIMITS,
      ),
    );
    expect(calls).toBe(1);
    expect(result).toMatchObject({ ok: true, routine: { blocker: null } });
  });
});
