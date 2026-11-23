// 手机批准动作确认（SIGLA-2253，规格 `docs/bot/desktop-node.md` §4.2–§4.4，ADR-0274 §3 / §5）。
// 接缝 B：`FakeDesktopNode` 用真 WS 连所有者 DO，扮演执行器（路由与验签在执行器核心测，这里只演它对外发的帧）。
// 只断言外部可观察行为：推送意图、手机批准卡的 HTTP 视图与提交结果、节点收到的 `approval` 帧、客户端确认展示帧、线程里的卡。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  DESKTOP_CONFIRMATION_FRAME,
  type DesktopApprovalRequestView,
  type DesktopNodeDownFrame,
} from "@sigla/execution-target/server";
import {
  DESKTOP_APPROVAL_VECTOR,
  FAKE_DESKTOP_MIRROR,
  FakeDesktopNode,
  type FakeDesktopDispatch,
} from "@sigla/execution-target/testing";
import { fakeApiKey } from "@sigla/model-access/testing";

import {
  callAs,
  installKek,
  ORIGIN,
  ownerStubOf,
  submitMessageFrame,
  upgradeAs,
  waitFor,
  type TestAccount,
} from "../tests/testing/ownerAccount";
import { mergedThread } from "../tests/testing/threadFrames";

const USER_ID = "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d5";
const DESKTOP: TestAccount = { token: "T".repeat(43), userId: USER_ID };
const WEB: TestAccount = { token: "X".repeat(43), userId: USER_ID };
/** 审批手机（会话 …d4）；第二部手机（…d6）不是这台电脑的审批手机。 */
const PHONE: TestAccount = { token: "P".repeat(43), userId: USER_ID };
const PHONE_SESSION = "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d4";
const OTHER_PHONE: TestAccount = { token: "Y".repeat(43), userId: USER_ID };
const APPROVER = { approverId: DESKTOP_APPROVAL_VECTOR.approverId, deviceName: "Pixel 9" };

const SNAPSHOT = {
  tabId: "3",
  url: "https://example.com/post/1",
  title: "A post",
  capturedAt: "2026-11-10T00:00:00.000Z",
  text: "Visible text",
};
const CONTENT = {
  botName: "Quant",
  category: "browser" as const,
  fields: [{ kind: "url" as const, value: SNAPSHOT.url }],
  tainted: false,
  background: false,
};

type Frame = Record<string, unknown>;

const fetchWorker = (request: Request) => exports.default.fetch(request);
const nodes: FakeDesktopNode[] = [];
let sequence = 0;

/** 一台在线、镜像里钉着审批手机的电脑；DO 侧落好「这把钥属于手机会话 …d4」（SIGLA-2252 钉住的结果）。 */
async function onlineWithPhone(): Promise<FakeDesktopNode> {
  const node = await FakeDesktopNode.pair({
    fetch: fetchWorker,
    origin: ORIGIN,
    sessionToken: DESKTOP.token,
    name: "MacBook Pro",
  });
  nodes.push(node);
  await runInDurableObject(ownerStubOf(WEB), (_i, state) => {
    state.storage.sql.exec(
      `INSERT INTO xt_desktop_approvers (approver_id, session_id, device_name, public_key, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      APPROVER.approverId,
      PHONE_SESSION,
      APPROVER.deviceName,
      DESKTOP_APPROVAL_VECTOR.approverPubKey,
      new Date().toISOString(),
    );
  });
  expect(await node.connect({ mirror: { ...FAKE_DESKTOP_MIRROR, approvers: [APPROVER] } })).toBe(
    101,
  );
  return node;
}

async function createBot(): Promise<string> {
  const created = await callAs(WEB, "/bots", { method: "POST", body: { name: "Quant" } });
  expect(created.status).toBe(201);
  return (await created.json<{ bot: { botId: string } }>()).bot.botId;
}

/** 起一轮聊天（不等跑完）：回收到的帧与「跑完」的 promise。 */
async function startChat(botId: string, text: string) {
  const ws = await upgradeAs(WEB, botId);
  if (typeof ws === "number") throw new Error(`ws upgrade failed: ${String(ws)}`);
  const frames: Frame[] = [];
  ws.addEventListener("message", (event) => {
    frames.push(JSON.parse(String(event.data)) as Frame);
  });
  ws.accept();
  await waitFor(() => frames.length > 0, 10_000, 25);
  sequence += 1;
  const requestId = `r${String(sequence)}`;
  ws.send(submitMessageFrame(WEB, requestId, text));
  const done = waitFor(
    () =>
      frames.some(
        (frame) =>
          frame["type"] === "cf_agent_use_chat_response" &&
          frame["id"] === requestId &&
          frame["done"] === true,
      ),
    20_000,
    25,
  );
  return { frames, done };
}

const browserRead = `[tool:desktop__browser_read@${JSON.stringify({ tabId: "3" })}]`;

/** 替身执行器：收到下发 → 等待中 → 要推手机（`approval_request`）。回下发与 requestId。 */
async function escalate(node: FakeDesktopNode, requestId: string): Promise<FakeDesktopDispatch> {
  const dispatched = new Promise<FakeDesktopDispatch>((resolve) => {
    node.onDispatch((dispatch) => {
      node.send({ type: "confirmation_status", actionId: dispatch.actionId, state: "pending" });
      node.send({
        type: "approval_request",
        actionId: dispatch.actionId,
        requestId,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        content: CONTENT,
      });
      resolve(dispatch);
    });
  });
  return dispatched;
}

async function pushedIntents(): Promise<{ intentId: string; template: Record<string, unknown> }[]> {
  return (
    env.SERVER as unknown as {
      pushedIntents(): Promise<{ intentId: string; template: Record<string, unknown> }[]>;
    }
  ).pushedIntents();
}

async function approvalView(account: TestAccount, requestId: string) {
  const response = await callAs(account, `/desktop-approvals/${requestId}`);
  return {
    status: response.status,
    body: response.status === 200 ? await response.json<DesktopApprovalRequestView>() : null,
  };
}

function submit(account: TestAccount, requestId: string, body: Record<string, unknown> = {}) {
  return callAs(account, `/desktop-approvals/${requestId}`, {
    method: "POST",
    body: {
      approverId: APPROVER.approverId,
      decision: "allow_once",
      ts: Date.now(),
      signature: DESKTOP_APPROVAL_VECTOR.signature,
      ...body,
    },
  });
}

/** 异步探针版 waitFor（HTTP 轮询用）。 */
async function waitAsync(probe: () => Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await probe())) {
    if (Date.now() > deadline) throw new Error("timed out waiting for probe");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function confirmationFrames(frames: Frame[]): Frame[] {
  return frames.filter((frame) => frame["type"] === DESKTOP_CONFIRMATION_FRAME);
}

beforeAll(installKek);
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
  await runInDurableObject(ownerStubOf(WEB), (_i, state) => {
    state.storage.sql.exec("DELETE FROM xt_desktop_actions");
    state.storage.sql.exec("DELETE FROM xt_desktop_nodes");
    state.storage.sql.exec("DELETE FROM xt_desktop_approvers");
  });
});

describe("手机批准（规格 §4.2–§4.4）", () => {
  it("推送触发 → 手机拉批准卡 → 提交转给电脑 → 已允许（由手机名），线程落定后仍看得到", async () => {
    const node = await onlineWithPhone();
    const requestId = crypto.randomUUID();
    const dispatched = escalate(node, requestId);
    const chat = await startChat(await createBot(), browserRead);
    const dispatch = await dispatched;

    // 推送：所有者级、不带内容，只带 requestId（点开进批准卡）+ 这台电脑审批手机的会话（server 只投这些手机，SIGLA-2261）
    await waitAsync(async () =>
      (await pushedIntents()).some((i) => i.intentId === `desktop_confirmation:${requestId}`),
    );
    const intent = (await pushedIntents()).find(
      (i) => i.intentId === `desktop_confirmation:${requestId}`,
    );
    expect(intent?.template).toEqual({
      key: "desktop_confirmation",
      requestId,
      sessions: [PHONE_SESSION],
    });

    // 批准卡：同一份结构化动作 + DO 账上的 actionHash；这部手机是审批手机
    const card = await approvalView(PHONE, requestId);
    expect(card).toEqual({
      status: 200,
      body: {
        requestId,
        nodeId: node.nodeId,
        nodeName: "MacBook Pro",
        actionHash: dispatch.action["actionHash"],
        // 执行器没带用户原话摘要 → 视图补 null（批准卡不出「你的请求」，SIGLA-2266）
        content: { ...CONTENT, userIntent: null },
        expiresAt: expect.any(String) as unknown as string,
        status: "pending",
        by: null,
        byName: null,
        approverId: APPROVER.approverId,
      },
    });
    // web / 桌面渲染层不能批，也看不到批准卡
    expect((await approvalView(WEB, requestId)).status).toBe(403);
    expect((await submit(WEB, requestId)).status).toBe(403);
    // 不是这台电脑审批手机的手机：卡只读，提交被拒
    expect((await approvalView(OTHER_PHONE, requestId)).body?.approverId).toBeNull();
    expect((await submit(OTHER_PHONE, requestId)).status).toBe(403);

    // 提交：DO 原样转给电脑（actionHash 用账上那一份），验签在电脑上
    const ts = Date.now();
    expect((await submit(PHONE, requestId, { ts })).status).toBe(202);
    const approval = (await node.waitFrame((frame) => frame.type === "approval")) as Extract<
      DesktopNodeDownFrame,
      { type: "approval" }
    >;
    expect(approval).toEqual({
      type: "approval",
      actionId: dispatch.actionId,
      requestId,
      approverId: APPROVER.approverId,
      actionHash: dispatch.action["actionHash"],
      decision: "allow_once",
      ts,
      signature: DESKTOP_APPROVAL_VECTOR.signature,
    });

    // 电脑验过 → 已允许（手机）→ 执行
    node.send({
      type: "confirmation_status",
      actionId: dispatch.actionId,
      state: "allowed",
      by: "phone",
      approverId: APPROVER.approverId,
    });
    node.send({ type: "result", actionId: dispatch.actionId, status: "ok", output: SNAPSHOT });
    await chat.done;

    expect(confirmationFrames(chat.frames).at(-1)).toMatchObject({
      state: "allowed",
      by: "phone",
      byName: "Pixel 9",
    });
    const part = mergedThread(chat.frames)
      .flatMap((message) => (message["parts"] as Frame[] | undefined) ?? [])
      .find((item) => item["type"] === "tool-desktop__browser_read");
    expect((part?.["output"] as Frame)["cards"]).toContainEqual({
      kind: "desktop.confirmation",
      state: "allowed",
      by: "phone",
      byName: "Pixel 9",
      action: "desktop__browser_read",
      executionTarget: { kind: "desktop", nodeId: node.nodeId, name: "MacBook Pro" },
    });
    expect((await approvalView(PHONE, requestId)).body).toMatchObject({
      status: "allowed",
      by: "phone",
      byName: "Pixel 9",
    });
  });

  it("`confirmation_resolved` 广播：电脑先允许 → 在连客户端收到已允许（电脑），手机卡随即落定、再提交 409", async () => {
    const node = await onlineWithPhone();
    const requestId = crypto.randomUUID();
    const dispatched = escalate(node, requestId);
    const chat = await startChat(await createBot(), browserRead);
    const dispatch = await dispatched;
    await waitAsync(async () => (await approvalView(PHONE, requestId)).status === 200);

    node.send({
      type: "confirmation_status",
      actionId: dispatch.actionId,
      state: "allowed",
      by: "desktop",
    });
    await waitAsync(async () => (await approvalView(PHONE, requestId)).body?.status === "allowed");
    expect((await approvalView(PHONE, requestId)).body).toMatchObject({
      status: "allowed",
      by: "desktop",
      byName: null,
    });
    const late = await submit(PHONE, requestId);
    expect(late.status).toBe(409);
    expect(await late.json()).toEqual({ error: "ALREADY_RESOLVED" });
    expect(node.frames.some((frame) => frame.type === "approval")).toBe(false);

    node.send({ type: "result", actionId: dispatch.actionId, status: "ok", output: SNAPSHOT });
    await chat.done;
    expect(confirmationFrames(chat.frames).map((frame) => [frame["state"], frame["by"]])).toEqual([
      ["pending", null],
      ["allowed", "desktop"],
    ]);
  });

  it("手机拒绝：工具回 confirmation_denied，落定的终态卡带「由 <手机名>」", async () => {
    const node = await onlineWithPhone();
    const requestId = crypto.randomUUID();
    const dispatched = escalate(node, requestId);
    const chat = await startChat(await createBot(), browserRead);
    const dispatch = await dispatched;
    await waitAsync(async () => (await approvalView(PHONE, requestId)).status === 200);

    node.send({
      type: "confirmation_status",
      actionId: dispatch.actionId,
      state: "denied",
      by: "phone",
      approverId: APPROVER.approverId,
    });
    await chat.done;

    const part = mergedThread(chat.frames)
      .flatMap((message) => (message["parts"] as Frame[] | undefined) ?? [])
      .find((item) => item["type"] === "tool-desktop__browser_read");
    expect(part?.["output"]).toMatchObject({
      error: "confirmation_denied",
      cards: [
        {
          kind: "desktop.confirmation",
          state: "denied",
          by: "phone",
          byName: "Pixel 9",
        },
      ],
    });
    expect((await approvalView(PHONE, requestId)).body).toMatchObject({
      status: "denied",
      by: "phone",
      byName: "Pixel 9",
    });
  });

  it("超时：电脑报 timeout → 工具回 confirmation_timeout、手机卡关闭不可批", async () => {
    const node = await onlineWithPhone();
    const requestId = crypto.randomUUID();
    const dispatched = escalate(node, requestId);
    const chat = await startChat(await createBot(), browserRead);
    const dispatch = await dispatched;
    await waitAsync(async () => (await approvalView(PHONE, requestId)).status === 200);

    node.send({ type: "confirmation_status", actionId: dispatch.actionId, state: "timeout" });
    await chat.done;

    const part = mergedThread(chat.frames)
      .flatMap((message) => (message["parts"] as Frame[] | undefined) ?? [])
      .find((item) => item["type"] === "tool-desktop__browser_read");
    expect(part?.["output"]).toMatchObject({ error: "confirmation_timeout" });
    expect((await approvalView(PHONE, requestId)).body).toMatchObject({
      status: "closed",
      by: null,
    });
    expect((await submit(PHONE, requestId)).status).toBe(409);
  });

  it("不存在的批准请求 → 404；签名形状不对 → 400", async () => {
    await onlineWithPhone();
    expect((await approvalView(PHONE, "nope")).status).toBe(404);
    expect((await submit(PHONE, "nope", { signature: "short" })).status).toBe(400);
  });
});
