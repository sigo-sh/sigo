// 审批手机：扫码钉住的转发、删除下发、手机会话结束联动（SIGLA-2252，规格 `docs/bot/desktop-node.md` §2 / §4.4，ADR-0274 §5）。
// 接缝 B：`FakeDesktopNode` 用真 HTTP + 真 WS 连所有者 DO，只断言外部可观察行为（HTTP 状态、下行帧、设置视图）。
// 电脑一侧（验 `mac`、加固确认、写入）由替身照执行器的约定演：验过 `mac` 才回 `added` 并在镜像里带上。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  desktopApproverPairingMac,
  verifyDesktopApproverPairingMac,
  type DesktopNodeDownFrame,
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
import { DESKTOP_SWEEP_CALLBACK } from "./owner/routineAlarms";

const USER_ID = "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d5";
const DESKTOP: TestAccount = { token: "T".repeat(43), userId: USER_ID };
const WEB: TestAccount = { token: "X".repeat(43), userId: USER_ID };
/** 手机 1 / 手机 2（同一所有者的两部手机，会话分别撤销）。 */
const PHONE: TestAccount = { token: "P".repeat(43), userId: USER_ID };
const PHONE_SESSION = "d5d5d5d5-d5d5-4d5d-8d5d-d5d5d5d5d5d4";
const SECOND_PHONE: TestAccount = { token: "Y".repeat(43), userId: USER_ID };

/** 第二把审批公钥（第二部手机）：真 P-256，现生成。 */
async function freshApproverKey(): Promise<string> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  let binary = "";
  for (const byte of raw) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

const fetchWorker = (request: Request) => exports.default.fetch(request);
const server = () =>
  env.SERVER as unknown as { setSessionActive(sessionId: string, active: boolean): Promise<void> };
const nodes: FakeDesktopNode[] = [];
/** 替身执行器的一次性扫码密钥（真执行器每次「添加审批手机」现生成）。 */
const K = DESKTOP_APPROVAL_VECTOR.k;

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

async function view(account: TestAccount = WEB): Promise<DesktopNodesView> {
  const response = await callAs(account, "/desktop-nodes");
  expect(response.status).toBe(200);
  return response.json<DesktopNodesView>();
}

async function pairPhone(
  node: FakeDesktopNode,
  account: TestAccount,
  approverPubKey: string,
  mac?: string,
): Promise<Response> {
  return callAs(account, `/desktop-nodes/${node.nodeId}/approvers`, {
    method: "POST",
    body: {
      approverPubKey,
      deviceName: "  iPhone   16 ",
      mac: mac ?? (await desktopApproverPairingMac({ k: K, nodeId: node.nodeId, approverPubKey })),
    },
  });
}

/**
 * 替身执行器收到 `approver_pair`：验 `mac`（用自己的 `k`），过了就「main 写入」→ 回结论并报新镜像；不过回 `invalid`。
 * 返回它收到的那一帧。
 */
async function actAsExecutor(
  node: FakeDesktopNode,
  mirror: { current: DesktopNodeMirror },
  approverId: string,
  hardwareClick = true,
): Promise<Extract<DesktopNodeDownFrame, { type: "approver_pair" }>> {
  const frame = (await node.waitFrame(
    (item) => item.type === "approver_pair" && !handled.has(item.pairingId),
  )) as Extract<DesktopNodeDownFrame, { type: "approver_pair" }>;
  handled.add(frame.pairingId);
  const valid = await verifyDesktopApproverPairingMac({
    k: K,
    nodeId: node.nodeId,
    approverPubKey: frame.approverPubKey,
    mac: frame.mac,
  });
  if (!valid) {
    node.send({ type: "approver_pair_result", pairingId: frame.pairingId, outcome: "invalid" });
    return frame;
  }
  if (!hardwareClick) {
    node.send({ type: "approver_pair_result", pairingId: frame.pairingId, outcome: "denied" });
    return frame;
  }
  mirror.current = {
    ...mirror.current,
    approvers: [...mirror.current.approvers, { approverId, deviceName: frame.deviceName }],
  };
  node.send({ type: "mirror", mirror: mirror.current });
  node.send({ type: "approver_pair_result", pairingId: frame.pairingId, outcome: "added" });
  return frame;
}
const handled = new Set<string>();

async function pairingStatus(
  node: FakeDesktopNode,
  pairingId: string,
  account: TestAccount = PHONE,
): Promise<string> {
  const response = await callAs(
    account,
    `/desktop-nodes/${node.nodeId}/approver-pairings/${pairingId}`,
  );
  expect(response.status).toBe(200);
  return (await response.json<{ status: string }>()).status;
}

async function waitFor(probe: () => Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await probe())) {
    if (Date.now() > deadline) throw new Error("condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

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

const approverRemovals = (node: FakeDesktopNode) =>
  node.frames.filter((frame) => frame.type === "approver_remove").map((frame) => frame.approverId);

beforeAll(installKek);
beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("desktop");
});
afterEach(async () => {
  for (const node of nodes.splice(0)) node.disconnect();
  await server().setSessionActive(PHONE_SESSION, true);
  for (const node of (await view()).nodes)
    await callAs(WEB, `/desktop-nodes/${node.nodeId}`, { method: "DELETE" });
  await runInDurableObject(ownerStubOf(DESKTOP), (_i, state) => {
    state.storage.sql.exec("DELETE FROM xt_desktop_nodes");
    state.storage.sql.exec("DELETE FROM xt_desktop_approvers");
  });
});

describe("扫码钉住：经 DO 转发（规格 §4.4 第 2 步）", () => {
  it("手机回传原样转给电脑；电脑验过 mac 并写入后，结果页 added、三端列表出现这部手机", async () => {
    const node = await connectedNode();
    const mirror = { current: FAKE_DESKTOP_MIRROR };
    const response = await pairPhone(node, PHONE, DESKTOP_APPROVAL_VECTOR.approverPubKey);
    expect(response.status).toBe(202);
    const body = await response.json<{ pairingId: string; approverId: string }>();
    // DO 从公钥自己算 id，不信客户端。
    expect(body.approverId).toBe(DESKTOP_APPROVAL_VECTOR.approverId);
    expect(await pairingStatus(node, body.pairingId)).toBe("pending");

    const frame = await actAsExecutor(node, mirror, body.approverId);
    // DO 不知道 `k`：它只转发，名字已规整。
    expect(frame.approverPubKey).toBe(DESKTOP_APPROVAL_VECTOR.approverPubKey);
    expect(frame.deviceName).toBe("iPhone 16");

    await waitFor(async () => (await pairingStatus(node, body.pairingId)) === "added");
    const [listed] = (await view()).nodes;
    expect(listed?.approvers).toEqual([
      { approverId: DESKTOP_APPROVAL_VECTOR.approverId, deviceName: "iPhone 16" },
    ]);
  });

  it("mac 错 → 电脑不写入，结果页 invalid；电脑上没点「添加」→ denied，列表都不出现", async () => {
    const node = await connectedNode();
    const mirror = { current: FAKE_DESKTOP_MIRROR };
    const wrong = await pairPhone(
      node,
      PHONE,
      DESKTOP_APPROVAL_VECTOR.approverPubKey,
      DESKTOP_APPROVAL_VECTOR.mac, // 别的 nodeId 的 mac
    );
    const { pairingId: wrongId } = await wrong.json<{ pairingId: string }>();
    await actAsExecutor(node, mirror, DESKTOP_APPROVAL_VECTOR.approverId);
    await waitFor(async () => (await pairingStatus(node, wrongId)) === "invalid");

    const unclicked = await pairPhone(node, PHONE, DESKTOP_APPROVAL_VECTOR.approverPubKey);
    const { pairingId } = await unclicked.json<{ pairingId: string }>();
    await actAsExecutor(node, mirror, DESKTOP_APPROVAL_VECTOR.approverId, false);
    await waitFor(async () => (await pairingStatus(node, pairingId)) === "denied");
    expect((await view()).nodes[0]?.approvers).toEqual([]);
  });

  it("没验过 mac 的回传改不了已有手机的归属：别的手机会话拿同一把公钥乱填 mac，原手机会话结束才删", async () => {
    const node = await connectedNode();
    const mirror = { current: FAKE_DESKTOP_MIRROR };
    await pairPhone(node, PHONE, DESKTOP_APPROVAL_VECTOR.approverPubKey);
    await actAsExecutor(node, mirror, DESKTOP_APPROVAL_VECTOR.approverId);
    await waitFor(async () => (await view()).nodes[0]?.approvers.length === 1);

    // 手机 2 冒用手机 1 的公钥、mac 乱填：电脑回 invalid，归属仍是手机 1 的会话。
    const hijack = await pairPhone(
      node,
      SECOND_PHONE,
      DESKTOP_APPROVAL_VECTOR.approverPubKey,
      DESKTOP_APPROVAL_VECTOR.mac,
    );
    const { pairingId } = await hijack.json<{ pairingId: string }>();
    await actAsExecutor(node, mirror, DESKTOP_APPROVAL_VECTOR.approverId);
    await waitFor(async () => (await pairingStatus(node, pairingId, SECOND_PHONE)) === "invalid");
    const bound = await runInDurableObject(ownerStubOf(DESKTOP), (_i, state) =>
      state.storage.sql
        .exec<{ session_id: string }>("SELECT session_id FROM xt_desktop_approvers")
        .toArray(),
    );
    expect(bound).toEqual([{ session_id: PHONE_SESSION }]);
  });

  it("只有手机 App 能当审批手机：web / 桌面会话 403；公钥形状不对 400；电脑离线 409；别的电脑 404", async () => {
    const node = await connectedNode();
    expect((await pairPhone(node, WEB, DESKTOP_APPROVAL_VECTOR.approverPubKey)).status).toBe(403);
    expect((await pairPhone(node, DESKTOP, DESKTOP_APPROVAL_VECTOR.approverPubKey)).status).toBe(
      403,
    );
    expect((await pairPhone(node, PHONE, DESKTOP_APPROVAL_VECTOR.nodePubKey)).status).toBe(400);
    const notMac = await callAs(PHONE, `/desktop-nodes/${node.nodeId}/approvers`, {
      method: "POST",
      body: { approverPubKey: DESKTOP_APPROVAL_VECTOR.approverPubKey, deviceName: "x", mac: "!" },
    });
    expect(notMac.status).toBe(400);
    const elsewhere = await callAs(PHONE, `/desktop-nodes/not-a-node/approvers`, {
      method: "POST",
      body: {
        approverPubKey: DESKTOP_APPROVAL_VECTOR.approverPubKey,
        deviceName: "x",
        mac: DESKTOP_APPROVAL_VECTOR.mac,
      },
    });
    expect(elsewhere.status).toBe(404);
    node.disconnect();
    await node.waitClosed();
    await waitFor(async () => (await view()).nodes[0]?.online === false);
    expect((await pairPhone(node, PHONE, DESKTOP_APPROVAL_VECTOR.approverPubKey)).status).toBe(409);
  });

  it("结果页只回这台电脑的请求：换个 nodeId 查 404", async () => {
    const node = await connectedNode();
    const response = await pairPhone(node, PHONE, DESKTOP_APPROVAL_VECTOR.approverPubKey);
    const { pairingId } = await response.json<{ pairingId: string }>();
    const other = await callAs(PHONE, `/desktop-nodes/other/approver-pairings/${pairingId}`);
    expect(other.status).toBe(404);
  });
});

describe("删审批手机：三端可删、DO 下发（收紧）", () => {
  it("在线：web 端删 → 下发 approver_remove，列表当场不再显示；电脑回镜像后欠删记录清掉", async () => {
    const node = await connectedNode();
    const mirror = { current: FAKE_DESKTOP_MIRROR };
    await pairPhone(node, PHONE, DESKTOP_APPROVAL_VECTOR.approverPubKey);
    await actAsExecutor(node, mirror, DESKTOP_APPROVAL_VECTOR.approverId);
    await waitFor(async () => (await view()).nodes[0]?.approvers.length === 1);

    const removed = await callAs(
      WEB,
      `/desktop-nodes/${node.nodeId}/approvers/${DESKTOP_APPROVAL_VECTOR.approverId}`,
      { method: "DELETE" },
    );
    expect(removed.status).toBe(204);
    await node.waitFrame((frame) => frame.type === "approver_remove");
    expect((await view()).nodes[0]?.approvers).toEqual([]);

    node.send({ type: "mirror", mirror: { ...mirror.current, approvers: [] } });
    await waitFor(async () =>
      runInDurableObject(
        ownerStubOf(DESKTOP),
        (_i, state) =>
          state.storage.sql.exec("SELECT 1 FROM xt_desktop_approver_removals").toArray().length ===
          0,
      ),
    );
    // 不在镜像里的 id → 404。
    const again = await callAs(
      PHONE,
      `/desktop-nodes/${node.nodeId}/approvers/${DESKTOP_APPROVAL_VECTOR.approverId}`,
      { method: "DELETE" },
    );
    expect(again.status).toBe(404);
  });

  it("离线：删除先记欠删、列表不显示；电脑上线握手报旧镜像 → DO 补发删除", async () => {
    const node = await connectedNode();
    const mirror = { current: FAKE_DESKTOP_MIRROR };
    await pairPhone(node, PHONE, DESKTOP_APPROVAL_VECTOR.approverPubKey);
    await actAsExecutor(node, mirror, DESKTOP_APPROVAL_VECTOR.approverId);
    await waitFor(async () => (await view()).nodes[0]?.approvers.length === 1);
    node.disconnect();
    await node.waitClosed();

    const removed = await callAs(
      PHONE,
      `/desktop-nodes/${node.nodeId}/approvers/${DESKTOP_APPROVAL_VECTOR.approverId}`,
      { method: "DELETE" },
    );
    expect(removed.status).toBe(204);
    expect((await view()).nodes[0]?.approvers).toEqual([]);

    const back = node.twin();
    nodes.push(back);
    expect(await back.connect({ mirror: mirror.current })).toBe(101);
    await back.waitFrame(
      (frame) =>
        frame.type === "approver_remove" && frame.approverId === DESKTOP_APPROVAL_VECTOR.approverId,
    );
  });

  it("删了再扫码钉回来：欠删作废，镜像到了不会又被删", async () => {
    const node = await connectedNode();
    const mirror = { current: FAKE_DESKTOP_MIRROR };
    await pairPhone(node, PHONE, DESKTOP_APPROVAL_VECTOR.approverPubKey);
    await actAsExecutor(node, mirror, DESKTOP_APPROVAL_VECTOR.approverId);
    await waitFor(async () => (await view()).nodes[0]?.approvers.length === 1);
    await callAs(
      WEB,
      `/desktop-nodes/${node.nodeId}/approvers/${DESKTOP_APPROVAL_VECTOR.approverId}`,
      {
        method: "DELETE",
      },
    );
    await node.waitFrame((frame) => frame.type === "approver_remove");

    mirror.current = { ...mirror.current, approvers: [] };
    await pairPhone(node, PHONE, DESKTOP_APPROVAL_VECTOR.approverPubKey);
    const before = approverRemovals(node).length;
    await actAsExecutor(node, mirror, DESKTOP_APPROVAL_VECTOR.approverId);
    await waitFor(async () => (await view()).nodes[0]?.approvers.length === 1);
    expect(approverRemovals(node).length).toBe(before);
  });
});

describe("手机会话结束 → DO 通知所有电脑删该公钥（规格 §2）", () => {
  it("巡检发现手机 1 的会话已结束：在线电脑收到删除、列表移除；手机 2 不受影响", async () => {
    const node = await connectedNode();
    const mirror = { current: FAKE_DESKTOP_MIRROR };
    const second = await freshApproverKey();
    await pairPhone(node, PHONE, DESKTOP_APPROVAL_VECTOR.approverPubKey);
    await actAsExecutor(node, mirror, DESKTOP_APPROVAL_VECTOR.approverId);
    const secondPairing = await pairPhone(node, SECOND_PHONE, second);
    const { approverId: secondId } = await secondPairing.json<{ approverId: string }>();
    await actAsExecutor(node, mirror, secondId);
    await waitFor(async () => (await view()).nodes[0]?.approvers.length === 2);

    await server().setSessionActive(PHONE_SESSION, false);
    await runSweep();

    await node.waitFrame(
      (frame) =>
        frame.type === "approver_remove" && frame.approverId === DESKTOP_APPROVAL_VECTOR.approverId,
    );
    expect(approverRemovals(node)).not.toContain(secondId);
    expect((await view()).nodes[0]?.approvers.map((item) => item.approverId)).toEqual([secondId]);
  });

  it("会话结束时电脑离线：上线握手报的镜像里还有它 → DO 当场下发删除", async () => {
    const node = await connectedNode();
    const mirror = { current: FAKE_DESKTOP_MIRROR };
    await pairPhone(node, PHONE, DESKTOP_APPROVAL_VECTOR.approverPubKey);
    await actAsExecutor(node, mirror, DESKTOP_APPROVAL_VECTOR.approverId);
    await waitFor(async () => (await view()).nodes[0]?.approvers.length === 1);

    // 另一台在线电脑让巡检照常排着；这台先下线。
    const other = await connectedNode();
    node.disconnect();
    await node.waitClosed();
    await server().setSessionActive(PHONE_SESSION, false);
    await runSweep();
    expect(other.connected).toBe(true);

    const back = node.twin();
    nodes.push(back);
    expect(await back.connect({ mirror: mirror.current })).toBe(101);
    await back.waitFrame(
      (frame) =>
        frame.type === "approver_remove" && frame.approverId === DESKTOP_APPROVAL_VECTOR.approverId,
    );
  });

  it("镜像里出现 DO 不认识的审批手机（不是经 DO 钉的）→ 下发删除", async () => {
    const node = await connectedNode({
      ...FAKE_DESKTOP_MIRROR,
      approvers: [{ approverId: "unknown-approver", deviceName: "Ghost" }],
    });
    await node.waitFrame(
      (frame) => frame.type === "approver_remove" && frame.approverId === "unknown-approver",
    );
    expect((await view()).nodes[0]?.approvers).toEqual([]);
  });
});
