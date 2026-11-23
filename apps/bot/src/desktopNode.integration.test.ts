// 桌面节点：接入、节点通道与撤销（SIGLA-2245，ADR-0262，规格 `docs/bot/desktop-node.md` §2 / §11）。
// 接缝 B：`FakeDesktopNode` 用真 HTTP + 真 WS 连所有者 DO，只断言外部可观察行为（HTTP 状态、关闭码、下行帧、设置视图）。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { BOT_WS_CLOSE } from "@sigla/bot/server";
import { type DesktopNodesView } from "@sigla/execution-target/server";
import { FakeDesktopNode } from "@sigla/execution-target/testing";

import {
  callAs,
  installKek,
  ORIGIN,
  ownerStubOf,
  type TestAccount,
} from "../tests/testing/ownerAccount";
import { DESKTOP_SWEEP_CALLBACK } from "./owner/routineAlarms";

const USER_ID = "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d5";
/** 电脑会话 1（大部分用例的父会话）。 */
const DESKTOP: TestAccount = { token: "T".repeat(43), userId: USER_ID };
const DESKTOP_SESSION = "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d1";
/** 电脑会话 2：父会话撤销用例专用，撤了不牵连别的用例。 */
const SECOND_DESKTOP: TestAccount = { token: "W".repeat(43), userId: USER_ID };
const SECOND_SESSION = "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d2";
/** 同一所有者的 web 会话：能看能收紧，不能接入。 */
const WEB: TestAccount = { token: "X".repeat(43), userId: USER_ID };

const fetchWorker = (request: Request) => exports.default.fetch(request);
const server = () =>
  env.SERVER as unknown as {
    setSessionActive(sessionId: string, active: boolean): Promise<void>;
  };
const nodes: FakeDesktopNode[] = [];

function pair(account: TestAccount = DESKTOP, name = "MacBook Pro"): Promise<FakeDesktopNode> {
  return FakeDesktopNode.pair({
    fetch: fetchWorker,
    origin: ORIGIN,
    sessionToken: account.token,
    name,
  }).then((node) => {
    nodes.push(node);
    return node;
  });
}

async function connected(node: FakeDesktopNode, options = {}): Promise<FakeDesktopNode> {
  expect(await node.connect(options)).toBe(101);
  return node;
}

async function view(account: TestAccount = WEB): Promise<DesktopNodesView> {
  const response = await callAs(account, "/desktop-nodes");
  expect(response.status).toBe(200);
  return response.json<DesktopNodesView>();
}

async function setDesktopConfig(value: unknown): Promise<void> {
  await env.BOT_CONFIG.put("desktop", typeof value === "string" ? value : JSON.stringify(value));
}

function sweepJobs() {
  return runInDurableObject(ownerStubOf(DESKTOP), (_i, state) =>
    state.storage.sql
      .exec<{ id: string; time: number }>(
        "SELECT id, time FROM cf_agents_jobs WHERE fn = ?",
        DESKTOP_SWEEP_CALLBACK,
      )
      .toArray(),
  );
}

/** 把 5 分钟巡检拨到「刚到期」并跑一次 alarm。 */
async function runSweep(): Promise<void> {
  await runInDurableObject(ownerStubOf(DESKTOP), (_i, state) => {
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ? WHERE fn = ?",
      Date.now() - 1000,
      DESKTOP_SWEEP_CALLBACK,
    );
  });
  await runDurableObjectAlarm(ownerStubOf(DESKTOP));
}

async function waitUntil(probe: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!probe()) {
    if (Date.now() > deadline) throw new Error("condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

beforeAll(installKek);
beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("desktop");
});
afterEach(async () => {
  for (const node of nodes.splice(0)) node.disconnect();
  await server().setSessionActive(DESKTOP_SESSION, true);
  await server().setSessionActive(SECOND_SESSION, true);
  await env.BOT_CONFIG.delete("desktop");
  for (const node of (await view()).nodes) {
    await callAs(WEB, `/desktop-nodes/${node.nodeId}`, { method: "DELETE" });
  }
  // 没认领的接入行也占台数（防刷），用例之间清掉。
  await runInDurableObject(ownerStubOf(DESKTOP), (_i, state) => {
    state.storage.sql.exec("DELETE FROM xt_desktop_nodes");
  });
});

describe("接入（enroll / claim）", () => {
  it("只有 client = desktop 的会话能接入；同名电脑自动加序号", async () => {
    const fromWeb = await FakeDesktopNode.enroll({
      fetch: fetchWorker,
      origin: ORIGIN,
      sessionToken: WEB.token,
    });
    expect(fromWeb.status).toBe(403);

    const first = await pair(DESKTOP, "Studio");
    const second = await pair(DESKTOP, "studio");
    expect(first.name).toBe("Studio");
    expect(second.name).toBe("studio (2)");
  });

  it("接入码用一次即废：重用被拒", async () => {
    const enrolled = await FakeDesktopNode.enroll({
      fetch: fetchWorker,
      origin: ORIGIN,
      sessionToken: DESKTOP.token,
    });
    const options = { fetch: fetchWorker, origin: ORIGIN, code: enrolled.code! };
    const node = await FakeDesktopNode.claim(options);
    expect(node).toBeInstanceOf(FakeDesktopNode);
    nodes.push(node as FakeDesktopNode);
    expect(await FakeDesktopNode.claim(options)).toBe(401);
  });

  it("接入码 60 s 过期：过期后认领被拒", async () => {
    const enrolled = await FakeDesktopNode.enroll({
      fetch: fetchWorker,
      origin: ORIGIN,
      sessionToken: DESKTOP.token,
    });
    await runInDurableObject(ownerStubOf(DESKTOP), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE xt_desktop_nodes SET enrollment_expires_at = ? WHERE node_id = ?",
        new Date(Date.now() - 1000).toISOString(),
        enrolled.nodeId!,
      );
    });
    expect(
      await FakeDesktopNode.claim({ fetch: fetchWorker, origin: ORIGIN, code: enrolled.code! }),
    ).toBe(401);
  });

  it("伪造的接入码（MAC 不符）在 Worker 层就被拒", async () => {
    const enrolled = await FakeDesktopNode.enroll({
      fetch: fetchWorker,
      origin: ORIGIN,
      sessionToken: DESKTOP.token,
    });
    const [user, raw] = enrolled.code!.split(".");
    expect(
      await FakeDesktopNode.claim({
        fetch: fetchWorker,
        origin: ORIGIN,
        code: `${user!}.${raw!}.${"A".repeat(43)}`,
      }),
    ).toBe(401);
  });

  it("台数上限：KV maxNodesPerOwner 满额后接入回 409", async () => {
    await setDesktopConfig({ v: 1, maxNodesPerOwner: 2 });
    await pair(DESKTOP, "One");
    await pair(DESKTOP, "Two");
    const third = await FakeDesktopNode.enroll({
      fetch: fetchWorker,
      origin: ORIGIN,
      sessionToken: DESKTOP.token,
    });
    expect(third.status).toBe(409);
  });
});

describe("改名（SIGLA-2258）", () => {
  const rename = (account: TestAccount, nodeId: string, name: string) =>
    callAs(account, `/desktop-nodes/${nodeId}`, { method: "PATCH", body: { name } });

  it("三端都能改；所有者内唯一——重名自动加序号，视图随新名", async () => {
    const first = await pair(DESKTOP, "Studio");
    const second = await pair(DESKTOP, "Air");

    // web 改第一台，撞上第二台的名字：不报错，自动加序号（与接入时同一套规则）。
    const collided = await rename(WEB, first.nodeId!, "air");
    expect(collided.status).toBe(200);
    expect(await collided.json()).toEqual({ name: "air (2)" });
    expect((await view()).nodes.find((node) => node.nodeId === first.nodeId)?.name).toBe("air (2)");

    // 再改成自己当前的名字：不叠序号。
    const same = await rename(WEB, first.nodeId!, "air (2)");
    expect(await same.json()).toEqual({ name: "air (2)" });

    // 桌面会话（client = desktop）也能改；空名 / 不存在的节点被拒。
    const desktopRename = await rename(DESKTOP, second.nodeId!, "Loft");
    expect(desktopRename.status).toBe(200);
    expect(await desktopRename.json()).toEqual({ name: "Loft" });
    expect((await rename(WEB, second.nodeId!, "   ")).status).toBe(400);
    expect((await rename(WEB, "missing", "Ghost")).status).toBe(404);
  });
});

describe("节点签名换 ticket 与连接", () => {
  it("签名超出 ±60 s 被拒", async () => {
    const node = await pair();
    expect((await node.requestTicket({ ts: Date.now() - 61_000 })).status).toBe(401);
    expect((await node.requestTicket({ ts: Date.now() + 61_000 })).status).toBe(401);
    expect((await node.requestTicket()).status).toBe(201);
  });

  it("nonce 重放被拒；别人的私钥签名被拒", async () => {
    const node = await pair();
    const nonce = "replayed-nonce-0001";
    expect((await node.requestTicket({ nonce })).status).toBe(201);
    expect((await node.requestTicket({ nonce })).status).toBe(401);
    const stranger = (await crypto.subtle.generateKey("Ed25519", false, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    expect((await node.requestTicket({ signWith: stranger.privateKey })).status).toBe(401);
  });

  it("ticket 一次性：同一张升级两次，第二次被拒", async () => {
    const node = await pair();
    const { ticket } = await node.requestTicket();
    expect(await node.upgrade(ticket!)).toBe(101);
    expect(await node.upgrade(ticket!)).toBe(401);
  });

  it("新连接顶旧连接：旧连接以 4007 让位且不重连，新连接仍在线", async () => {
    const old = await connected(await pair());
    const fresh = old.twin();
    nodes.push(fresh);
    expect(await fresh.connect()).toBe(101);
    expect((await old.waitClosed()).code).toBe(BOT_WS_CLOSE.nodeReplaced);
    expect(old.wouldReconnect).toBe(false);
    await waitUntil(() => fresh.connected);
    const [row] = (await view()).nodes;
    expect(row?.online).toBe(true);
  });

  it("未知帧拒收：连接不断，之后的镜像照常生效", async () => {
    const node = await connected(await pair());
    node.sendRaw(JSON.stringify({ type: "shell_exec", command: "rm -rf ~" }));
    node.send({
      type: "mirror",
      mirror: { enabled: true, trusted: true, approvers: [], capabilities: {} },
    });
    await waitUntil(() => node.connected);
    let row: DesktopNodesView["nodes"][number] | undefined;
    for (let attempt = 0; attempt < 50 && !row?.trusted; attempt += 1) {
      [row] = (await view()).nodes;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(row).toMatchObject({ online: true, enabled: true, trusted: true });
    expect(node.closed).toBeNull();
  });

  it("节点连接只挂 5 分钟巡检", async () => {
    await connected(await pair());
    await waitUntil(() => true);
    const jobs = await sweepJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.time - Date.now()).toBeLessThanOrEqual(300_000 + 5_000);
  });
});

describe("收紧：移除 4005 / 远程关 4006", () => {
  it("移除（web 端）→ 4005 且不重连；之后换 ticket 被拒、列表里没了", async () => {
    const node = await connected(await pair());
    expect((await callAs(WEB, `/desktop-nodes/${node.nodeId}`, { method: "DELETE" })).status).toBe(
      204,
    );
    expect((await node.waitClosed()).code).toBe(BOT_WS_CLOSE.nodeRemoved);
    expect(node.wouldReconnect).toBe(false);
    expect((await node.requestTicket()).status).toBe(401);
    expect((await view()).nodes).toHaveLength(0);
  });

  it("远程关（在线）→ 4006 且不重连；列表显示已关、远程打不开", async () => {
    const node = await connected(await pair());
    expect(
      (await callAs(WEB, `/desktop-nodes/${node.nodeId}/disable`, { method: "POST" })).status,
    ).toBe(204);
    expect((await node.waitClosed()).code).toBe(BOT_WS_CLOSE.nodeDisabled);
    expect(node.wouldReconnect).toBe(false);
    const [row] = (await view()).nodes;
    // 在线时 4006 即送达：列表显示已关，没有待送达的远程关
    expect(row).toMatchObject({ enabled: false, disabledRemotely: false, online: false });
    // 没有远程打开的入口
    expect(
      (await callAs(WEB, `/desktop-nodes/${node.nodeId}/enable`, { method: "POST" })).status,
    ).toBe(404);
  });

  it("远程关（离线）：下次握手先执行 4006", async () => {
    const node = await connected(await pair());
    node.disconnect();
    await node.waitClosed();
    for (let attempt = 0; attempt < 50 && (await view()).nodes[0]?.online; attempt += 1)
      await new Promise((resolve) => setTimeout(resolve, 20));
    await callAs(WEB, `/desktop-nodes/${node.nodeId}/disable`, { method: "POST" });
    expect((await view()).nodes[0]).toMatchObject({ enabled: false, disabledRemotely: true });
    expect(await node.connect()).toBe(101);
    expect((await node.waitClosed()).code).toBe(BOT_WS_CLOSE.nodeDisabled);
    expect((await view()).nodes[0]).toMatchObject({ enabled: false, disabledRemotely: false });
  });

  it("远程关信任（在线）：下发 trust_off → 节点回镜像 → 列表改为需确认；远程打不开", async () => {
    const node = await connected(await pair());
    node.send({
      type: "mirror",
      mirror: { enabled: true, trusted: true, approvers: [], capabilities: {} },
    });
    let row: DesktopNodesView["nodes"][number] | undefined;
    for (let attempt = 0; attempt < 50 && !row?.trusted; attempt += 1) {
      [row] = (await view()).nodes;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(row).toMatchObject({ trusted: true, online: true });

    const response = await callAs(WEB, `/desktop-nodes/${node.nodeId}/trust`, {
      method: "POST",
      body: { trusted: false },
    });
    expect(response.status).toBe(204);
    await waitUntil(() => node.frames.some((frame) => frame.type === "trust_off"));

    // 执行器收到后转 main 关掉，回镜像；DO 只存镜像，视图随镜像更新。
    node.send({
      type: "mirror",
      mirror: { enabled: true, trusted: false, approvers: [], capabilities: {} },
    });
    for (let attempt = 0; attempt < 50 && row?.trusted; attempt += 1) {
      [row] = (await view()).nodes;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(row).toMatchObject({ trusted: false, enabled: true, online: true });

    // 远程无法打开：请求体只有 { trusted: false }，true 被接口拒。
    expect(
      (
        await callAs(WEB, `/desktop-nodes/${node.nodeId}/trust`, {
          method: "POST",
          body: { trusted: true },
        })
      ).status,
    ).toBe(400);
  });

  it("远程关信任（离线）：409，让用户在电脑上关", async () => {
    const node = await connected(await pair());
    node.disconnect();
    await node.waitClosed();
    for (let attempt = 0; attempt < 50 && (await view()).nodes[0]?.online; attempt += 1)
      await new Promise((resolve) => setTimeout(resolve, 20));

    expect(
      (
        await callAs(WEB, `/desktop-nodes/${node.nodeId}/trust`, {
          method: "POST",
          body: { trusted: false },
        })
      ).status,
    ).toBe(409);
  });

  it("远程关送达后，用户在这台电脑上重新打开 → 能连上、列表恢复已开", async () => {
    const node = await connected(await pair());
    await callAs(WEB, `/desktop-nodes/${node.nodeId}/disable`, { method: "POST" });
    await node.waitClosed();
    // 本机重新打开开关 = 执行器带 enabled 镜像重连
    expect(await node.connect()).toBe(101);
    let row: DesktopNodesView["nodes"][number] | undefined;
    for (let attempt = 0; attempt < 50 && !row?.enabled; attempt += 1) {
      [row] = (await view()).nodes;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(row).toMatchObject({ enabled: true, online: true });
    expect(node.closed).toBeNull();
  });
});

describe("父会话结束 = 移除节点（ADR-0262 §4 / §5）", () => {
  it("下发前复验：父会话已失效 → 不下发、节点移除、连接 4005", async () => {
    const node = await connected(await pair(SECOND_DESKTOP));
    await server().setSessionActive(SECOND_SESSION, false);
    const result = await ownerStubOf(DESKTOP).executionTarget().dispatchToDesktopNode(node.nodeId, {
      type: "cancel",
      actionId: "a-1",
    });
    expect(result).toEqual({ ok: false, error: "node_removed" });
    expect((await node.waitClosed()).code).toBe(BOT_WS_CLOSE.nodeRemoved);
    expect(node.frames).toHaveLength(0);
    expect((await view()).nodes).toHaveLength(0);
  });

  it("父会话有效时照常下发", async () => {
    const node = await connected(await pair(SECOND_DESKTOP));
    await waitUntil(() => node.connected);
    expect(
      await ownerStubOf(DESKTOP).executionTarget().dispatchToDesktopNode(node.nodeId, {
        type: "cancel",
        actionId: "a-2",
      }),
    ).toEqual({ ok: true });
    expect(await node.waitFrame((frame) => frame.type === "cancel")).toEqual({
      type: "cancel",
      actionId: "a-2",
    });
  });

  it("5 分钟巡检：空闲连接的父会话失效 → 断开 4005、节点移除；另一会话的节点不受影响", async () => {
    const revoked = await connected(await pair(SECOND_DESKTOP, "Revoked"));
    const kept = await connected(await pair(DESKTOP, "Kept"));
    await server().setSessionActive(SECOND_SESSION, false);
    await runSweep();
    expect((await revoked.waitClosed()).code).toBe(BOT_WS_CLOSE.nodeRemoved);
    expect(kept.closed).toBeNull();
    expect((await view()).nodes.map((row) => row.name)).toEqual(["Kept"]);
  });

  it("换 ticket 时父会话已失效 → 401 NODE_REMOVED，节点移除", async () => {
    const node = await pair(SECOND_DESKTOP);
    await server().setSessionActive(SECOND_SESSION, false);
    expect(await node.requestTicket()).toMatchObject({ status: 401, error: "NODE_REMOVED" });
    expect((await view()).nodes).toHaveLength(0);
  });
});

describe("KV desktop 运维开关（规格 §11）", () => {
  it("enabled = false：换 ticket / 接入回 503；在线节点巡检时以 4003 断开（会重连）", async () => {
    const node = await connected(await pair());
    await setDesktopConfig({ v: 1, enabled: false });
    expect((await node.requestTicket()).status).toBe(503);
    expect(
      (
        await FakeDesktopNode.enroll({
          fetch: fetchWorker,
          origin: ORIGIN,
          sessionToken: DESKTOP.token,
        })
      ).status,
    ).toBe(503);
    // 下发前现读 KV：急停 ≤ 60 s 生效，不等巡检断连
    expect(
      await ownerStubOf(DESKTOP).executionTarget().dispatchToDesktopNode(node.nodeId, {
        type: "cancel",
        actionId: "a-3",
      }),
    ).toEqual({ ok: false, error: "desktop_unavailable" });
    await runSweep();
    expect((await node.waitClosed()).code).toBe(BOT_WS_CLOSE.accessRevoked);
    expect(node.wouldReconnect).toBe(true);
  });

  it("enabled = false：已发的接入码也认领不了", async () => {
    const enrolled = await FakeDesktopNode.enroll({
      fetch: fetchWorker,
      origin: ORIGIN,
      sessionToken: DESKTOP.token,
    });
    await setDesktopConfig({ v: 1, enabled: false });
    expect(
      await FakeDesktopNode.claim({ fetch: fetchWorker, origin: ORIGIN, code: enrolled.code! }),
    ).toBe(401);
  });

  it("KV 形状不对 fail-closed：等同急停", async () => {
    const node = await pair();
    await setDesktopConfig("not json");
    expect((await node.requestTicket()).status).toBe(503);
    await setDesktopConfig({ v: 9, enabled: true });
    expect((await node.requestTicket()).status).toBe(503);
  });

  it("minAppVersion：旧版换 ticket 回 426；已在线的旧版在巡检时断开（4008）", async () => {
    const node = await connected(await pair(), { appVersion: "1.0.0" });
    await setDesktopConfig({ v: 1, minAppVersion: "1.2.0" });
    expect((await node.requestTicket({ appVersion: "1.1.9" })).status).toBe(426);
    expect((await node.requestTicket({ appVersion: "1.2.0" })).status).toBe(201);
    await runSweep();
    expect((await node.waitClosed()).code).toBe(BOT_WS_CLOSE.appOutdated);
    expect(node.wouldReconnect).toBe(false);
  });
});
