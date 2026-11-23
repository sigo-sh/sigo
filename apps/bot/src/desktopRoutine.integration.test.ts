// Routine 绑定一台电脑（SIGLA-2259，规格 `docs/bot/desktop-node.md` §6，ADR-0267 §2 / §7 / §8 / ADR-0274 §9 / ADR-0277 §7）。
// 接缝 B：`FakeDesktopNode` 用真 WS 连所有者 DO，扮演执行器（确认路由在执行器核心测，这里只演它对外发的帧）。只断言外部可观察
// 行为：下发帧（含 `source`）、线程里的 tool 调用与错误码、Routine 视图、推送意图、Run 的污染位与收尾状态。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type Run } from "@sigla/bot/server";
import {
  DESKTOP_APPROVAL_VECTOR,
  FAKE_DESKTOP_MIRROR,
  FakeDesktopNode,
  type FakeDesktopDispatch,
} from "@sigla/execution-target/testing";
import { fakeApiKey } from "@sigla/model-access/testing";
import type { BotPushIntent } from "@sigla/notifications/contract";
import { type RoutineView } from "@sigla/routines/server";
import type { AttestedAgentAuthorization, TradingPolicyView } from "@sigla/trade-execution/server";
import { signAgentApprovalForTest } from "@sigla/trade-execution/testing";

import { callExecution, setRoutineAutoTrade } from "../tests/testing/execution";
import {
  callAs,
  installKek,
  ORIGIN,
  ownerStubOf,
  waitFor,
  type TestAccount,
} from "../tests/testing/ownerAccount";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";
import { CHECK_TICK_CALLBACK, ROUTINE_FIRE_CALLBACK } from "./owner/routineAlarms";

const USER_ID = "77777777-7777-4777-8777-777777777777";
const MASTER_PRIVATE_KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
/** 手机（委托授权签名用；`client = mobile`）。 */
const PHONE: TestAccount = { token: "7".repeat(43), userId: USER_ID };
/** 审批手机的会话（只用作推送定向目标，不发请求）。 */
const PHONE_SESSION = "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d7";
/** 建 bot / 改 Routine / 看执行端用的 web 会话。 */
const WEB: TestAccount = { token: "V".repeat(43), userId: USER_ID };
/** 电脑会话（enroll 只认 `client = desktop`）。 */
const DESKTOP: TestAccount = { token: "O".repeat(43), userId: USER_ID };

const SCHEDULE = { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "UTC" };
const SNAPSHOT = {
  tabId: "3",
  url: "https://example.com/post/1",
  title: "A post",
  capturedAt: "2026-11-10T00:00:00.000Z",
  text: "Visible text of the page",
};
const ORDER = { coin: "BTC", side: "buy", notionalUsd: "50", orderType: "market" };

const fetchWorker = (request: Request) => exports.default.fetch(request);
const WEBHOOK = { type: "webhook", v: 1 } as const;

/** 生成 webhook 地址并投一封来件，跑派活 alarm（SIGLA-2439）。 */
async function deliverWebhook(botId: string, routineId: string, body = "{}"): Promise<void> {
  const generated = await callAs(WEB, `/bots/${botId}/routines/${routineId}/webhook`, {
    method: "POST",
  });
  expect(generated.status).toBe(201);
  const { url } = await generated.json<{ url: string }>();
  const accepted = await exports.default.fetch(new Request(url, { method: "POST", body }));
  expect(accepted.status).toBe(202);
  await runDurableObjectAlarm(ownerStub());
}
const nodes: FakeDesktopNode[] = [];
let dispatchSequence = 0;

function ownerStub() {
  return ownerStubOf(WEB) as unknown as DurableObjectStub<BotOwner>;
}

async function pair(name = "MacBook Pro"): Promise<FakeDesktopNode> {
  const node = await FakeDesktopNode.pair({
    fetch: fetchWorker,
    origin: ORIGIN,
    sessionToken: DESKTOP.token,
    name,
  });
  nodes.push(node);
  return node;
}

/** 在线、且钉了一部审批手机（动作确认只推审批手机，SIGLA-2261）。 */
async function onlineWithPhone(): Promise<FakeDesktopNode> {
  const node = await pair();
  const approver = { approverId: DESKTOP_APPROVAL_VECTOR.approverId, deviceName: "Pixel 9" };
  await runInDurableObject(ownerStub(), (_instance, state) => {
    state.storage.sql.exec(
      `INSERT INTO xt_desktop_approvers (approver_id, session_id, device_name, public_key, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      approver.approverId,
      PHONE_SESSION,
      approver.deviceName,
      DESKTOP_APPROVAL_VECTOR.approverPubKey,
      new Date().toISOString(),
    );
  });
  expect(await node.connect({ mirror: { ...FAKE_DESKTOP_MIRROR, approvers: [approver] } })).toBe(
    101,
  );
  return node;
}

async function online(name = "MacBook Pro"): Promise<FakeDesktopNode> {
  const node = await pair(name);
  expect(await node.connect()).toBe(101);
  return node;
}

async function createBot(): Promise<string> {
  const created = await callAs(WEB, "/bots", { method: "POST", body: { name: "Quant" } });
  expect(created.status).toBe(201);
  return (await created.json<{ bot: { botId: string } }>()).bot.botId;
}

async function createRoutine(
  botId: string,
  input: {
    readonly task: string;
    readonly desktopNodeId: string | null;
    readonly autoTrade?: string;
  },
): Promise<RoutineView> {
  const response = await callAs(WEB, `/bots/${botId}/routines`, {
    method: "POST",
    body: {
      name: "On my Mac",
      task: input.task,
      trigger: SCHEDULE,
      desktopNodeId: input.desktopNodeId,
    },
  });
  expect(response.status).toBe(201);
  const { routine } = await response.json<{ routine: RoutineView }>();
  // 授权住执行环境：手机会话在那边开（SIG-91）
  if (input.autoTrade !== undefined)
    expect((await setRoutineAutoTrade(PHONE, routine.routineId, input.autoTrade)).status).toBe(200);
  return (await callAs(WEB, `/bots/${botId}/routines/${routine.routineId}`))
    .json<{
      routine: RoutineView;
    }>()
    .then((detail) => detail.routine);
}

const browserRead = (input: Record<string, unknown> = { tabId: "3" }) =>
  `[tool:desktop__browser_read@${JSON.stringify(input)}]`;

/** 快进 Routine 的定时器：把 job 拨到刚到期并跑 alarm（同 routineAutoTrade.integration.test.ts）。 */
async function fire(routineId: string): Promise<void> {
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

/** 条件检查的一拍：把这一档的节拍 job 拨到刚到期并跑 alarm（同 condition.integration.test.ts）。 */
async function fastForwardTick(intervalMin: number): Promise<void> {
  await runInDurableObject(ownerStub(), (_i, state) => {
    const job = state.storage.sql
      .exec<{ id: string; payload: string }>(
        "SELECT id, payload FROM cf_agents_jobs WHERE fn = ?",
        CHECK_TICK_CALLBACK,
      )
      .toArray()
      .find((row) => row.payload.includes(`"intervalMin":${String(intervalMin)}`));
    if (job === undefined) throw new Error("interval has no tick");
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ? WHERE id = ?",
      Date.now() - 1000,
      job.id,
    );
  });
  await runDurableObjectAlarm(ownerStub());
}

async function runsOfRoutine(routineId: string): Promise<Run[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByRoutine(routineId, 20),
  );
}

async function settledRun(routineId: string): Promise<Run> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const [run] = await runsOfRoutine(routineId);
    if (run && run.status !== "running") return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}

function toolCallsOf(runId: string) {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listToolCalls(runId),
  );
}

function routineView(routineId: string) {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).routines.get(routineId),
  );
}

async function pushedIntents(): Promise<BotPushIntent[]> {
  return (env.SERVER as unknown as { pushedIntents(): Promise<BotPushIntent[]> }).pushedIntents();
}

/**
 * 替身执行器：Routine 来源的动作按「未信任」走——先报等待中、再发 `approval_request`（真执行器在这里直接推手机，不弹电脑上的
 * 确认窗）；给了 `confirmation` 就按它收口。
 */
function respond(
  node: FakeDesktopNode,
  options: {
    readonly confirmation?: "allowed" | "denied" | "timeout" | "user_away" | "trusted";
    readonly hold?: boolean;
    readonly output?: unknown;
  } = {},
): FakeDesktopDispatch[] {
  const seen: FakeDesktopDispatch[] = [];
  node.onDispatch((dispatch) => {
    seen.push(dispatch);
    if (options.hold === true) return;
    const confirmation = options.confirmation ?? "trusted";
    dispatchSequence += 1;
    node.send({
      type: "confirmation_status",
      actionId: dispatch.actionId,
      state: confirmation === "timeout" ? "pending" : confirmation,
    });
    if (confirmation === "timeout") {
      node.send({
        type: "approval_request",
        actionId: dispatch.actionId,
        requestId: `req-${String(dispatchSequence)}`,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        content: {
          botName: "Quant",
          category: "browser",
          fields: [{ kind: "url", value: SNAPSHOT.url }],
          tainted: true,
          background: false,
        },
      });
      node.send({ type: "confirmation_status", actionId: dispatch.actionId, state: "timeout" });
      return;
    }
    if (confirmation === "trusted" || confirmation === "allowed")
      node.send({
        type: "result",
        actionId: dispatch.actionId,
        status: "ok",
        output: options.output ?? SNAPSHOT,
      });
  });
  return seen;
}

beforeAll(async () => {
  await installKek();
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("desktop");
  const credential = await callAs(WEB, "/credentials", {
    method: "POST",
    body: { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok") },
  });
  expect([201, 409]).toContain(credential.status);
});

afterEach(async () => {
  for (const node of nodes.splice(0)) node.disconnect();
  const { bots } = await (await callAs(WEB, "/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await callAs(WEB, `/bots/${bot.botId}`, { method: "DELETE" });
  await runInDurableObject(ownerStub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM xt_desktop_actions");
    state.storage.sql.exec("DELETE FROM xt_desktop_nodes");
    state.storage.sql.exec("DELETE FROM xt_desktop_approvers");
  });
  const { defaults } = await (
    await callExecution(PHONE, "/trading-policy")
  ).json<TradingPolicyView>();
  await callExecution(PHONE, "/trading-policy", { method: "PUT", body: { policy: defaults } });
});

describe("Routine 绑定一台电脑（SIGLA-2259，规格 §6）", () => {
  it("绑定了 X：Routine Run 能看到桌面工具，下发帧带 source=routine，只发到 X（多台电脑也不问）", async () => {
    const first = await online("MacBook Pro");
    const firstDispatches = respond(first);
    const second = await online("Studio");
    const secondDispatches = respond(second);
    const botId = await createBot();
    const routine = await createRoutine(botId, {
      task: browserRead(),
      desktopNodeId: first.nodeId,
    });

    await fire(routine.routineId);
    const run = await settledRun(routine.routineId);

    expect(run).toMatchObject({ source: "routine", status: "succeeded", readUntrusted: true });
    expect(firstDispatches).toHaveLength(1);
    expect(secondDispatches).toHaveLength(0);
    // 下发帧带来源（执行器据此不弹电脑上的确认窗、直接推手机）
    const dispatch = first.frames.find((frame) => frame.type === "dispatch");
    expect(dispatch).toMatchObject({ type: "dispatch", source: "routine" });
    // 托盘写 Routine 名；Routine 的任务模板不是用户原话，不带「你的请求」（SIGLA-2266）
    expect(dispatch).toMatchObject({ context: { routineName: "On my Mac" } });
    expect(dispatch?.type === "dispatch" ? dispatch.context?.userIntent : "x").toBeUndefined();
    const calls = await toolCallsOf(run.runId);
    expect(calls).toMatchObject([{ tool: "desktop__browser_read", ok: true }]);
  });

  it("绑定了电脑的 Routine 改成 webhook：绑定清掉，来件 Run 拿不到 desktop__*、不下发（SIGLA-2439，ADR-0305 §9）", async () => {
    const node = await online();
    const dispatches = respond(node);
    const botId = await createBot();
    const routine = await createRoutine(botId, {
      task: browserRead(),
      desktopNodeId: node.nodeId,
    });

    const changed = await callAs(WEB, `/bots/${botId}/routines/${routine.routineId}`, {
      method: "PATCH",
      body: { trigger: WEBHOOK, desktopNodeId: node.nodeId },
    });
    expect(changed.status).toBe(200);
    expect((await changed.json<{ routine: RoutineView }>()).routine.desktopNodeId).toBeNull();
    // 执行期兜底：库里即便还留着绑定（存量 / 竞态），webhook Routine 也拿不到桌面包
    await runInDurableObject(ownerStub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE routine_routines SET desktop_node_id = ? WHERE routine_id = ?",
        node.nodeId,
        routine.routineId,
      );
    });

    await deliverWebhook(botId, routine.routineId);
    const run = await settledRun(routine.routineId);

    expect(run).toMatchObject({
      status: "succeeded",
      delivery: { deliveryId: expect.any(String) },
    });
    expect(dispatches).toHaveLength(0);
    expect(await toolCallsOf(run.runId)).toEqual([]);
  });

  it("绑到不存在 / 关着开关的电脑：写回 422 desktop_node_not_found", async () => {
    const node = await online();
    const botId = await createBot();
    const missing = await callAs(WEB, `/bots/${botId}/routines`, {
      method: "POST",
      body: {
        name: "Ghost",
        task: "read a page",
        trigger: SCHEDULE,
        desktopNodeId: "not-a-node",
      },
    });
    expect(missing.status).toBe(422);
    expect(await missing.json()).toEqual({ error: "DESKTOP_NODE_NOT_FOUND" });

    // 关掉开关的电脑也不能绑（可见条件本就不成立）
    await runInDurableObject(ownerStub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE xt_desktop_nodes SET mirror = ? WHERE node_id = ?",
        JSON.stringify({ enabled: false, trusted: false, approvers: [] }),
        node.nodeId,
      );
    });
    const off = await callAs(WEB, `/bots/${botId}/routines`, {
      method: "POST",
      body: {
        name: "Off",
        task: "read a page",
        trigger: SCHEDULE,
        desktopNodeId: node.nodeId,
      },
    });
    expect(off.status).toBe(422);
    expect(await off.json()).toEqual({ error: "DESKTOP_NODE_NOT_FOUND" });
  });

  it("没绑电脑：桌面包对这条 Routine 不可见，调用被拒、不下发", async () => {
    const node = await online();
    const dispatches = respond(node);
    const botId = await createBot();
    const routine = await createRoutine(botId, { task: browserRead(), desktopNodeId: null });

    await fire(routine.routineId);
    const run = await settledRun(routine.routineId);

    expect(run.status).toBe("succeeded");
    expect(dispatches).toHaveLength(0);
    // 工具根本不在可见集里：AI SDK 直接按 unavailable 拒，不落 run_tool_calls、不下发
    expect(await toolCallsOf(run.runId)).toEqual([]);
  });

  it("传了别的电脑的名字：只解析绑定的那台，回 node_not_found，不下发", async () => {
    const first = await online("MacBook Pro");
    const firstDispatches = respond(first);
    const second = await online("Studio");
    const secondDispatches = respond(second);
    const botId = await createBot();
    const routine = await createRoutine(botId, {
      task: browserRead({ tabId: "3", node: "Studio" }),
      desktopNodeId: first.nodeId,
    });

    await fire(routine.routineId);
    const run = await settledRun(routine.routineId);

    expect(run.status).toBe("succeeded");
    expect(firstDispatches).toHaveLength(0);
    expect(secondDispatches).toHaveLength(0);
    expect((await toolCallsOf(run.runId))[0]).toMatchObject({
      tool: "desktop__browser_read",
      ok: false,
      errorCode: "node_not_found",
    });
  });

  it("绑定的电脑离线：照常跑，回 desktop_offline，不下发", async () => {
    const node = await online();
    respond(node);
    node.disconnect();
    const botId = await createBot();
    const routine = await createRoutine(botId, {
      task: browserRead(),
      desktopNodeId: node.nodeId,
    });

    await fire(routine.routineId);
    const run = await settledRun(routine.routineId);

    expect(run.status).toBe("succeeded");
    expect(node.frames.filter((frame) => frame.type === "dispatch")).toEqual([]);
    expect((await toolCallsOf(run.runId))[0]).toMatchObject({
      tool: "desktop__browser_read",
      ok: false,
      errorCode: "desktop_offline",
    });
  });

  it("绑定的电脑被移除：字段保留原 id、桌面包消失；详情视图按执行端列表判「已移除」", async () => {
    const node = await online();
    const dispatches = respond(node);
    const botId = await createBot();
    const routine = await createRoutine(botId, {
      task: browserRead(),
      desktopNodeId: node.nodeId,
    });

    const removed = await callAs(WEB, `/desktop-nodes/${node.nodeId}`, { method: "DELETE" });
    expect(removed.status).toBe(204);
    expect(await routineView(routine.routineId)).toMatchObject({ desktopNodeId: node.nodeId });
    // 视图跟着镜像走：绑定仍在，但已不在执行端列表里 = 壳出「绑定的电脑已移除」横幅
    const listed = await callAs(WEB, `/bots/${botId}/routines/${routine.routineId}`);
    const view = (await listed.json<{ routine: RoutineView }>()).routine;
    expect(view.desktopNodeId).toBe(node.nodeId);
    const desktopNodes = await (
      await callAs(WEB, "/desktop-nodes")
    ).json<{ nodes: { nodeId: string }[] }>();
    expect(desktopNodes.nodes.map((item) => item.nodeId)).not.toContain(node.nodeId);

    await fire(routine.routineId);
    const run = await settledRun(routine.routineId);
    expect(run.status).toBe("succeeded");
    expect(dispatches).toHaveLength(0);
  });

  it("未信任：动作直接推手机（approval_request → 推送意图），5 分钟超时算这步失败、Run 继续", async () => {
    const node = await onlineWithPhone();
    respond(node, { confirmation: "timeout" });
    const botId = await createBot();
    const routine = await createRoutine(botId, {
      task: browserRead(),
      desktopNodeId: node.nodeId,
    });

    await fire(routine.routineId);
    const run = await settledRun(routine.routineId);

    // 推手机：DO 收到 approval_request 后投一条 `desktop_confirmation` 推送
    const pushed = await waitFor(
      async () => {
        const found = (await pushedIntents()).find(
          (intent) => intent.template.key === "desktop_confirmation",
        );
        return found ?? null;
      },
      5_000,
      50,
    );
    // 只投这台电脑的审批手机（SIGLA-2261）
    expect(pushed!.template).toMatchObject({
      key: "desktop_confirmation",
      sessions: [PHONE_SESSION],
    });
    // 每一步都推手机：执行器从不弹电脑上的确认窗（这一步在执行器里由 source=routine 决定，见 executorCore 测）
    expect(node.frames.find((frame) => frame.type === "dispatch")).toMatchObject({
      source: "routine",
    });

    expect(run.status).toBe("succeeded");
    expect((await toolCallsOf(run.runId))[0]).toMatchObject({
      tool: "desktop__browser_read",
      ok: false,
      errorCode: "confirmation_timeout",
    });
  });

  it("background: true 回 invalid_input、不下发", async () => {
    const node = await online();
    const dispatches = respond(node);
    const botId = await createBot();
    const routine = await createRoutine(botId, {
      task: `[tool:desktop__run@${JSON.stringify({ command: "npm test", background: true })}]`,
      desktopNodeId: node.nodeId,
    });

    await fire(routine.routineId);
    const run = await settledRun(routine.routineId);

    expect(run.status).toBe("succeeded");
    expect(dispatches).toHaveLength(0);
    expect((await toolCallsOf(run.runId))[0]).toMatchObject({
      tool: "desktop__run",
      ok: false,
      errorCode: "invalid_input",
    });
  });

  it("每台 Routine 在途至多 1 条：两台 bot 的 Routine 不并行占用同一台电脑", async () => {
    const node = await online();
    respond(node, { hold: true });
    // 同一个 bot 的两次 Run 会排在同一个会话上，这里用两台 bot 造真正并发的两条 Routine 来源。
    const firstBot = await createBot();
    const secondBot = await createBot();
    const first = await createRoutine(firstBot, {
      task: browserRead(),
      desktopNodeId: node.nodeId,
    });
    const second = await createRoutine(secondBot, {
      task: browserRead(),
      desktopNodeId: node.nodeId,
    });

    try {
      await fire(first.routineId);
      await waitFor(
        () => node.frames.filter((frame) => frame.type === "dispatch").length === 1,
        10_000,
        25,
      );
      await fire(second.routineId);
      const secondRun = await settledRun(second.routineId);

      expect(secondRun.status).toBe("succeeded");
      expect((await toolCallsOf(secondRun.runId))[0]).toMatchObject({
        tool: "desktop__browser_read",
        ok: false,
        errorCode: "desktop_busy",
      });
      // 每台在途仍只有第一条
      expect(node.frames.filter((frame) => frame.type === "dispatch")).toHaveLength(1);
    } finally {
      // 收口第一条，别把 DO 里的等待表留到下一个用例
      for (const frame of node.frames.filter((item) => item.type === "dispatch")) {
        node.send({ type: "result", actionId: frame.actionId, status: "ok", output: SNAPSHOT });
      }
      await settledRun(first.routineId);
    }
  }, 60_000);

  it("检查（条件触发器）永远不碰桌面节点：节拍照常跑，不下发任何帧", async () => {
    const node = await online();
    const dispatches = respond(node);
    const botId = await createBot();
    const response = await callAs(WEB, `/bots/${botId}/routines`, {
      method: "POST",
      body: {
        name: "Watcher",
        task: browserRead(),
        trigger: {
          type: "condition",
          v: 1,
          intervalMin: 5,
          conditions: [{ kind: "margin_ratio", v: 1, threshold: "0.9" }],
        },
        desktopNodeId: node.nodeId,
      },
    });
    expect(response.status).toBe(201);
    const routine = (await response.json<{ routine: RoutineView }>()).routine;

    await fastForwardTick(5);
    await fastForwardTick(5);

    expect(dispatches).toHaveLength(0);
    expect(node.frames.filter((frame) => frame.type === "dispatch")).toEqual([]);
    expect(await runsOfRoutine(routine.routineId)).toEqual([]);
  }, 30_000);
});

describe("Routine × 允许自动下单（SIGLA-2259，ADR-0267 §3）", () => {
  async function activateTrading(): Promise<void> {
    const issued = await callExecution(PHONE, "/delegations/hl/requests", { method: "POST" });
    if (issued.status === 409) return;
    const { request } = await issued.json<{ request: AttestedAgentAuthorization }>();
    const submitted = await callExecution(
      PHONE,
      `/delegations/requests/${request.request.requestId}/submit`,
      {
        method: "POST",
        body: await signAgentApprovalForTest(MASTER_PRIVATE_KEY, request.request),
      },
    );
    expect(submitted.status).toBe(200);
  }

  async function autoMode(): Promise<void> {
    const { policy } = await (
      await callExecution(PHONE, "/trading-policy")
    ).json<TradingPolicyView>();
    const saved = await callExecution(PHONE, "/trading-policy", {
      method: "PUT",
      body: { policy: { ...policy, mode: "auto" } },
    });
    expect(saved.status).toBe(200);
  }

  it("webhook 来件唤起的 Run：信号与意图一致、Routine 开着自动下单 ⇒ 自动执行（SIGLA-2445 解除 2439 临时底线）", async () => {
    await activateTrading();
    await autoMode();
    const botId = await createBot();
    const created = await callAs(WEB, `/bots/${botId}/routines`, {
      method: "POST",
      body: {
        name: "TV alert",
        task: `[tool:hl__place_order@${JSON.stringify(ORDER)}] buy`,
        trigger: WEBHOOK,
      },
    });
    expect(created.status).toBe(201);
    const { routine } = await created.json<{ routine: RoutineView }>();
    // 已是 webhook 的 Routine 上再开自动下单（只在手机上，ADR-0305 §6）
    expect((await setRoutineAutoTrade(PHONE, routine.routineId, "200")).status).toBe(200);
    const detail = await callAs(WEB, `/bots/${botId}/routines/${routine.routineId}`);
    expect((await detail.json<{ routine: RoutineView }>()).routine.autoTrade).toMatchObject({
      budgetUsd: "200",
    });

    await deliverWebhook(botId, routine.routineId, '{"ticker":"BTC","action":"buy"}');
    const run = await settledRun(routine.routineId);

    expect(run.status).toBe("succeeded");
    const approvals = await runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql
        .exec<{ id: string }>("SELECT approval_id AS id FROM bot_approvals WHERE bot_id = ?", botId)
        .toArray()
        .map(({ id }) => createOwnerStores(state.storage).approvals.get(id)!),
    );
    expect(approvals).toHaveLength(1);
    // 纯信号字段的来件不污染 Run（SIGLA-2440）；方向 / 标的一致 ⇒ 策略放行（三条校验的全量见 routineWebhookTradeGate）
    expect(approvals[0]).toMatchObject({
      status: "executed",
      decidedBy: "policy",
      sourceRunId: run.runId,
      reasonCodes: [],
    });
    const executions = await runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql
        .exec<{ n: number }>(
          "SELECT count(*) AS n FROM bot_approvals WHERE kind = 'venue_write' AND decided_by = 'policy' AND status = 'executed'",
        )
        .one(),
    );
    expect(executions.n).toBe(1);
  });

  it("调用过 desktop__* 的那次触发：下单转审批，不自动执行", async () => {
    await activateTrading();
    await autoMode();
    const node = await online();
    respond(node);
    const botId = await createBot();
    const routine = await createRoutine(botId, {
      task: `${browserRead()}[tool:hl__place_order@${JSON.stringify(ORDER)}] buy`,
      desktopNodeId: node.nodeId,
      autoTrade: "200",
    });

    await fire(routine.routineId);
    const run = await settledRun(routine.routineId);

    expect(run.status).toBe("succeeded");
    expect(run.readUntrusted).toBe(true);
    const approvals = await runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql
        .exec<{ id: string }>("SELECT approval_id AS id FROM bot_approvals WHERE bot_id = ?", botId)
        .toArray()
        .map(({ id }) => createOwnerStores(state.storage).approvals.get(id)!),
    );
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({ status: "pending", sourceRunId: run.runId });
    expect(approvals[0]?.reasonCodes).toContain("tainted_context");
    // 闸内自动档也没有执行：没有策略放行执行的交易写（投影；执行账本在交易执行环境，SIG-88）
    const executions = await runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql
        .exec<{ n: number }>(
          "SELECT count(*) AS n FROM bot_approvals WHERE kind = 'venue_write' AND decided_by = 'policy' AND status = 'executed'",
        )
        .one(),
    );
    expect(executions.n).toBe(0);
  });
});
