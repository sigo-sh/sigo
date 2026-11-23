// 桌面节点的留痕、审计与安全信号（SIGLA-2260，规格 `docs/bot/desktop-node.md` §9，ADR-0271 §2 / §4 / §6 经 ADR-0274 §13 /
// 0277 §11 修订）。接缝 B：`FakeDesktopNode` 用真 HTTP + 真 WS 连所有者 DO，断言外部可观察行为——所有者级审计事件、最近活动视图、
// 事故由遥测推出。所有事件 `bot_id` 为空（删 bot 保留、所有者硬删才删）。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  desktopApproverPairingMac,
  type DesktopNodeMirror,
  type DesktopNodesView,
} from "@sigla/execution-target/server";
import {
  DESKTOP_APPROVAL_VECTOR,
  FAKE_DESKTOP_MIRROR,
  FakeDesktopNode,
} from "@sigla/execution-target/testing";

import {
  callAs,
  installKek,
  ORIGIN,
  ownerStubOf,
  type TestAccount,
} from "../tests/testing/ownerAccount";
import { createOwnerStores } from "./owner/ownerStores";
import { DESKTOP_SWEEP_CALLBACK } from "./owner/routineAlarms";

const USER_ID = "f5f5f5f5-f5f5-4f5f-8f5f-f5f5f5f5f5f5";
const DESKTOP: TestAccount = { token: "S".repeat(43), userId: USER_ID };
const WEB: TestAccount = { token: "R".repeat(43), userId: USER_ID };
/** 手机（扫码钉住审批公钥的那一端）。 */
const PHONE: TestAccount = { token: "U".repeat(43), userId: USER_ID };
const WEB_SESSION = "f5f5f5f5-f5f5-4f5f-8f5f-f5f5f5f5f5f2";

/** 所有者级审计的一行（只断言本文件用到的字段）。 */
type OwnerAuditEvent = {
  readonly botId: string | null;
  readonly stage: string;
  readonly detail: Readonly<Record<string, unknown>>;
  readonly at: string;
};

const fetchWorker = (request: Request) => exports.default.fetch(request);
const server = () =>
  env.SERVER as unknown as { setSessionActive(sessionId: string, active: boolean): Promise<void> };
const nodes: FakeDesktopNode[] = [];

async function connectedNode(mirror: DesktopNodeMirror = FAKE_DESKTOP_MIRROR) {
  const node = await FakeDesktopNode.pair({
    fetch: fetchWorker,
    origin: ORIGIN,
    sessionToken: DESKTOP.token,
    name: "MacBook Pro",
  });
  nodes.push(node);
  expect(await node.connect({ mirror })).toBe(101);
  return node;
}

function auditEvents(): Promise<OwnerAuditEvent[]> {
  return runInDurableObject(ownerStubOf(DESKTOP), (_instance, state) =>
    createOwnerStores(state.storage).audit.listOwnerEvents(50),
  );
}

/** 某个 stage 的事件（可按 `detail.nodeId` 收窄到这台电脑；同一所有者的用例共享 DO）。 */
async function eventsOfStage(stage: string, nodeId?: string): Promise<OwnerAuditEvent[]> {
  const events = await auditEvents();
  return events.filter(
    (event) => event.stage === stage && (nodeId === undefined || event.detail["nodeId"] === nodeId),
  );
}

/** 轮询到条件成立（异步探针：`ownerAccount.waitFor` 只认同步探针）。 */
async function waitUntil(probe: () => Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await probe())) {
    if (Date.now() > deadline) throw new Error("condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function waitForStage(stage: string, count = 1, nodeId?: string): Promise<OwnerAuditEvent[]> {
  await waitUntil(async () => (await eventsOfStage(stage, nodeId)).length >= count);
  return eventsOfStage(stage, nodeId);
}

async function view(account: TestAccount = DESKTOP): Promise<DesktopNodesView> {
  const response = await callAs(account, "/desktop-nodes");
  expect(response.status).toBe(200);
  return response.json<DesktopNodesView>();
}

beforeAll(installKek);
beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("desktop");
  // 上一条用例留下的 enrolling / active 行会让电脑名去重变成「MacBook Pro (2)」。
  await runInDurableObject(ownerStubOf(DESKTOP), (_i, state) => {
    state.storage.sql.exec("DELETE FROM xt_desktop_nodes");
    state.storage.sql.exec("DELETE FROM xt_desktop_approvers");
  });
});
afterEach(async () => {
  for (const node of nodes.splice(0)) node.disconnect();
  await server().setSessionActive(WEB_SESSION, true);
  await runInDurableObject(ownerStubOf(DESKTOP), (_i, state) => {
    state.storage.sql.exec("DELETE FROM xt_desktop_nodes");
    state.storage.sql.exec("DELETE FROM xt_desktop_approvers");
  });
});

describe("所有者级审计：6 个 stage（规格 §9，ADR-0271 §2）", () => {
  it("接入完成写 desktop_node_enrolled（bot_id 为空，记节点名与 client）；只 enroll 不写", async () => {
    const enrolled = await callAs(DESKTOP, "/desktop-nodes/enroll", {
      method: "POST",
      // 用另一个名字，免得这台还没接入的行把下面的电脑名去重成「MacBook Pro (2)」。
      body: { name: "Other Mac" },
    });
    expect(enrolled.status).toBe(201);
    // 只是拿到接入码：还没接上，不算接入完成。
    expect(await eventsOfStage("desktop_node_enrolled")).toEqual([]);

    const node = await connectedNode();
    const [event] = await waitForStage("desktop_node_enrolled", 1, node.nodeId);
    expect(event).toMatchObject({
      botId: null,
      detail: { nodeId: node.nodeId, name: "MacBook Pro", client: "desktop" },
    });
  });

  it("信任打开 / 关闭都写，关闭记哪一端（远程关 → by: remote）", async () => {
    const node = await connectedNode();
    node.send({ type: "mirror", mirror: { ...FAKE_DESKTOP_MIRROR, trusted: true } });
    const [on] = await waitForStage("desktop_trust_changed", 1, node.nodeId);
    expect(on?.detail).toMatchObject({ nodeId: node.nodeId, on: true, source: "node_reported" });

    const off = await callAs(WEB, `/desktop-nodes/${node.nodeId}/trust`, {
      method: "POST",
      body: { trusted: false },
    });
    expect(off.status).toBe(204);
    await node.waitFrame((frame) => frame.type === "trust_off");
    node.send({ type: "mirror", mirror: { ...FAKE_DESKTOP_MIRROR, trusted: false } });
    const events = await waitForStage("desktop_trust_changed", 2, node.nodeId);
    expect(events[0]?.detail).toMatchObject({ on: false, by: "remote" });
  });

  it("审批手机：加由镜像差异推出，删由 DO 写（记 client）", async () => {
    const node = await connectedNode();
    const mirror = { current: FAKE_DESKTOP_MIRROR };
    const response = await callAs(PHONE, `/desktop-nodes/${node.nodeId}/approvers`, {
      method: "POST",
      body: {
        approverPubKey: DESKTOP_APPROVAL_VECTOR.approverPubKey,
        deviceName: "iPhone 16",
        mac: await desktopApproverPairingMac({
          k: DESKTOP_APPROVAL_VECTOR.k,
          nodeId: node.nodeId,
          approverPubKey: DESKTOP_APPROVAL_VECTOR.approverPubKey,
        }),
      },
    });
    expect(response.status).toBe(202);
    const { approverId } = await response.json<{ approverId: string }>();
    await node.waitFrame((frame) => frame.type === "approver_pair");
    mirror.current = {
      ...FAKE_DESKTOP_MIRROR,
      approvers: [{ approverId, deviceName: "iPhone 16" }],
    };
    node.send({ type: "mirror", mirror: mirror.current });
    node.send({ type: "approver_pair_result", pairingId: "", outcome: "added" });

    const [added] = await waitForStage("desktop_approver_changed", 1, node.nodeId);
    expect(added?.detail).toMatchObject({
      nodeId: node.nodeId,
      action: "added",
      deviceName: "iPhone 16",
      source: "node_reported",
    });

    const removed = await callAs(WEB, `/desktop-nodes/${node.nodeId}/approvers/${approverId}`, {
      method: "DELETE",
    });
    expect(removed.status).toBe(204);
    const events = await waitForStage("desktop_approver_changed", 2, node.nodeId);
    expect(events[0]?.detail).toMatchObject({
      action: "removed",
      deviceName: "iPhone 16",
      client: "web",
    });
  });

  it("远程关开关写 desktop_node_disabled（记 client）", async () => {
    const node = await connectedNode();
    const response = await callAs(WEB, `/desktop-nodes/${node.nodeId}/disable`, {
      method: "POST",
    });
    expect(response.status).toBe(204);
    const [event] = await waitForStage("desktop_node_disabled", 1, node.nodeId);
    expect(event).toMatchObject({
      botId: null,
      detail: { nodeId: node.nodeId, name: "MacBook Pro", client: "web" },
    });
  });

  it("移除写 desktop_node_removed（reason: owner，记 client）；移除后详情与最近活动都不再有这台电脑", async () => {
    const node = await connectedNode();
    const response = await callAs(WEB, `/desktop-nodes/${node.nodeId}`, { method: "DELETE" });
    expect(response.status).toBe(204);
    const [event] = await waitForStage("desktop_node_removed", 1, node.nodeId);
    expect(event).toMatchObject({
      botId: null,
      detail: { nodeId: node.nodeId, reason: "owner", client: "web" },
    });
    expect((await view()).nodes).toEqual([]);
  });

  it("父会话结束移除：reason 是 session_ended，没有 client", async () => {
    const node = await connectedNode();
    // 父会话换成 web 那条（server 侧置为已结束），再跑一次 5 分钟巡检（巡检只看在连的节点）。
    await runInDurableObject(ownerStubOf(DESKTOP), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE xt_desktop_nodes SET parent_session_id = ? WHERE node_id = ?",
        WEB_SESSION,
        node.nodeId,
      );
      state.storage.sql.exec(
        "UPDATE cf_agents_jobs SET time = ? WHERE fn = ?",
        Date.now() - 1_000,
        DESKTOP_SWEEP_CALLBACK,
      );
    });
    await server().setSessionActive(WEB_SESSION, false);
    await runDurableObjectAlarm(ownerStubOf(DESKTOP));
    const [event] = await waitForStage("desktop_node_removed", 1, node.nodeId);
    expect(event?.detail).toMatchObject({ reason: "session_ended" });
    expect(event?.detail["client"]).toBeUndefined();
  });
});

describe("遥测 → 事故审计与最近活动（ADR-0271 §4 / §6）", () => {
  it("事故信号推出 desktop_security_incident；detail 零内容（不带路径 / host / URL / 命令）", async () => {
    const node = await connectedNode();
    node.send({
      type: "telemetry",
      appVersion: "1.0.0",
      osVersion: "15.1",
      signals: [
        {
          category: "incident",
          code: "canary_breach",
          reason: "probe_readable",
          capability: "files",
          // 帧解码会丢掉这些多余字段（白名单），这里一起塞进来看它到底留下什么。
          path: "/Users/alice/.ssh/id_rsa",
          host: "binance.com",
          url: "https://binance.com/x",
          command: "cat ~/.ssh/id_rsa",
          nodeName: "Alice's MacBook",
        } as never,
      ],
    });
    const [event] = await waitForStage("desktop_security_incident", 1, node.nodeId);
    expect(event).toMatchObject({
      botId: null,
      detail: {
        nodeId: node.nodeId,
        code: "canary_breach",
        appVersion: "1.0.0",
        source: "node_reported",
        reason: "probe_readable",
        capability: "files",
      },
    });
    const text = JSON.stringify(event);
    for (const forbidden of ["/Users/alice", "binance.com", "https://", "cat ~/.ssh", "MacBook"])
      expect(text).not.toContain(forbidden);

    // 详情页「最近活动」把这台电脑的事故带出来（新在前）。
    const listed = (await view()).nodes.find((item) => item.nodeId === node.nodeId);
    expect(listed?.activity[0]).toMatchObject({
      stage: "desktop_security_incident",
      code: "canary_breach",
    });
  });

  it("待上报事故（debug_launch_rejected）同样落审计；非事故类信号不落", async () => {
    await connectedNode();
    const node = nodes[0]!;
    node.send({
      type: "pending_incidents",
      incidents: [{ code: "debug_launch_rejected", at: "2026-11-11T00:00:00.000Z" }],
    });
    const [event] = await waitForStage("desktop_security_incident", 1, node.nodeId);
    expect(event?.detail).toMatchObject({ code: "debug_launch_rejected" });

    node.send({
      type: "telemetry",
      appVersion: "1.0.0",
      osVersion: "15.1",
      signals: [{ category: "block", code: "blocked_finance_site", reason: "finance" }],
    });
    // 拦截类不进审计（只计数）。
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await eventsOfStage("desktop_security_incident", node.nodeId)).toHaveLength(1);
  });
});

describe("删除联动（ADR-0271 §7）", () => {
  it("所有者硬删清空 audit_events（各电脑上的本机日志不归平台删）", async () => {
    const node = await connectedNode();
    await waitForStage("desktop_node_enrolled", 1, node.nodeId);
    const removed = await callAs(DESKTOP, "/owner/data", { method: "DELETE" });
    expect([200, 204]).toContain(removed.status);
    // DO 存储整体清空（含 audit_events）；实例随后自重置。
    const rows = await runInDurableObject(ownerStubOf(DESKTOP), (_i, state) =>
      state.storage.sql
        .exec<{ count: number }>("SELECT COUNT(*) AS count FROM bot_audit_events")
        .toArray(),
    ).catch(() => [{ count: 0 }]);
    expect(rows[0]?.count ?? 0).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
  });
});
