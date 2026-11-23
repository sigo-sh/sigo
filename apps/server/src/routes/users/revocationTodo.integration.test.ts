/**
 * Web 先退出、手机持久撤销待办（SIGLA-1710，ADR-0207 §6）——真 workerd 上打整个 app（D1 + inbox Durable Object）。
 *
 * 待办不是一张单独的表：电脑会话结束（`endedAt`）而它的设备 agent 还没确认撤掉（`agentRevokedAt` 为空），会话行本身
 * 就是那条事项，绑着用户、环境（每环境一个库）、设备、agent 名与地址。手机拿它与链上 `extraAgents` 求交显示「待撤销」，
 * 再签一份新的 removal 交给中继。
 */
import { abortAllDurableObjects, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentRemoval } from "./sign-requests/agentRemovalRelay";
import type { PhoneSignInbox } from "./sign-requests/PhoneSignInbox";
import {
  call,
  clock,
  pairComputer,
  phoneLogin,
  redeem,
  resetUsers,
  runtime,
  SETTLE_WAIT,
  SIG,
  type Redeemed,
  type SessionItem,
} from "./testing/pairingTestKit";

const OLD_LOGIN = { agentName: "sigla-aaaaaa", agentAddress: "0x" + "a1".repeat(20) };
const NEW_LOGIN = { agentName: "sigla-bbbbbb", agentAddress: "0x" + "b2".repeat(20) };
const ZERO = "0x" + "00".repeat(20);

/** 手机金库签的撤销：同名 approveAgent 指向零地址、短效 `valid_until`（每次新 nonce，不复用旧签名材料）。 */
function removalOf(agentName: string, nonce: number) {
  return {
    action: {
      type: "approveAgent",
      signatureChainId: "0x66eee",
      hyperliquidChain: "Testnet",
      agentAddress: ZERO,
      agentName: `${agentName} valid_until ${nonce + 3_600_000}`,
      nonce,
    },
    nonce,
    signature: SIG,
  };
}

async function sessionsSeenByPhone(phoneToken: string) {
  const response = await call("/me/sessions", "GET", undefined, phoneToken);
  expect(response.status).toBe(200);
  return (await response.json<{ items: SessionItem[] }>()).items;
}

async function inboxOf(sessionId: string) {
  const row = await env.USER_DB.prepare("SELECT user_id FROM user_sessions WHERE session_id=?")
    .bind(sessionId)
    .first<{ user_id: string }>();
  return runtime.PHONE_SIGN_INBOX!.getByName(row!.user_id);
}

beforeEach(resetUsers);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Web 先退出后的持久撤销待办（SIGLA-1710）", () => {
  it("短期撤销请求过期、服务重启后待办仍在；手机稍后签新的 removal 完成，同一台电脑的新登录不受影响", async () => {
    const phone = await phoneLogin();
    const first = await pairComputer(phone, OLD_LOGIN);
    const oldWeb = await (await redeem(first.pairing)).json<Redeemed>();

    // Web 退出：先给手机发一条短期撤销请求，再结束本机会话（与 pairedPhoneRuntime 的顺序一致）。
    const request = await call(
      "/me/sign-requests",
      "POST",
      {
        kind: "revokeDevice",
        payload: { actions: [{ primaryType: "HyperliquidTransaction:ApproveAgent" }] },
      },
      oldWeb.accessToken,
    );
    expect(request.status).toBe(201);
    expect((await call("/auth/session", "DELETE", undefined, oldWeb.accessToken)).status).toBe(204);

    // 短期请求过期；DO 实例被丢弃（模拟服务重启 / 发版），只剩持久存储。
    clock.advance(130_000);
    await runDurableObjectAlarm(await inboxOf(oldWeb.sessionId));
    await abortAllDurableObjects();
    expect(await (await call("/me/sign-requests", "GET", undefined, phone.token)).json()).toEqual({
      items: [],
    });
    expect(
      (await sessionsSeenByPhone(phone.token)).find((s) => s.sessionId === oldWeb.sessionId),
    ).toMatchObject({
      agentName: OLD_LOGIN.agentName,
      agentAddress: OLD_LOGIN.agentAddress,
      agentRevokedAt: null,
      endedAt: expect.any(String),
    });

    // 同一台电脑重新扫码登录：新会话抽到新的 agent 名与地址。
    const second = await pairComputer(phone, NEW_LOGIN);
    const newWeb = await (await redeem(second.pairing)).json<Redeemed>();

    // 旧待办不能拿来撤新登录的授权：payload 名字对不上旧会话的 agent，整批拒收。
    const misdirected = await call(
      "/me/agent-removals",
      "POST",
      {
        items: [
          { sessionId: oldWeb.sessionId, request: removalOf(NEW_LOGIN.agentName, clock.now()) },
        ],
      },
      phone.token,
    );
    expect(misdirected.status).toBe(400);

    const submitted: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const body = JSON.parse(String(init?.body)) as {
          type?: string;
          user?: string;
          action?: { agentName?: string };
        };
        if (url.endsWith("/exchange")) {
          submitted.push(body.action?.agentName?.split(" ")[0] ?? "");
          return Response.json({ status: "ok", response: { type: "default" } });
        }
        // 旧 agent 在撤销提交前一直在链上（中继先核实目标还在），提交后才变 missing；新登录的 agent 一直在。
        if (url.endsWith("/info") && body.type === "userRole")
          return Response.json({
            role:
              body.user === OLD_LOGIN.agentAddress && submitted.includes(OLD_LOGIN.agentName)
                ? "missing"
                : "agent",
          });
        return new Response("unexpected", { status: 599 });
      }),
    );
    const accepted = await call(
      "/me/agent-removals",
      "POST",
      {
        items: [
          { sessionId: oldWeb.sessionId, request: removalOf(OLD_LOGIN.agentName, clock.now()) },
        ],
      },
      phone.token,
    );
    expect(accepted.status).toBe(202);
    const inbox = await inboxOf(oldWeb.sessionId);
    await runDurableObjectAlarm(inbox); // 提交 /exchange
    await runDurableObjectAlarm(inbox); // 轮询 userRole → missing

    // 闹钟排在「现在」，可能已在后台自行跑起来：等到落定再断言。
    await vi.waitFor(
      async () =>
        expect(
          (await sessionsSeenByPhone(phone.token)).find((s) => s.sessionId === oldWeb.sessionId)
            ?.agentRevokedAt,
        ).toEqual(expect.any(String)),
      SETTLE_WAIT,
    );
    expect(submitted).toEqual([OLD_LOGIN.agentName]);
    const sessions = await sessionsSeenByPhone(phone.token);
    expect(sessions.find((s) => s.sessionId === newWeb.sessionId)).toMatchObject({
      endedAt: null,
      agentRevokedAt: null,
    });
    expect((await call("/me", "GET", undefined, newWeb.accessToken)).status).toBe(200);
  });

  it("中继失败如实回报，待办仍在；手机重签后完成", async () => {
    const phone = await phoneLogin();
    const web = await (
      await redeem((await pairComputer(phone, OLD_LOGIN)).pairing)
    ).json<Redeemed>();
    expect((await call("/auth/session", "DELETE", undefined, web.accessToken)).status).toBe(204);

    let rejectNext = true;
    let submitted = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const body = JSON.parse(String(init?.body)) as { type?: string };
        if (url.endsWith("/exchange")) {
          if (rejectNext) {
            rejectNext = false;
            return Response.json({ status: "err", response: "Signature expired" });
          }
          submitted = true;
          return Response.json({ status: "ok", response: { type: "default" } });
        }
        if (url.endsWith("/info") && body.type === "userRole")
          return Response.json({ role: submitted ? "missing" : "agent" });
        return new Response("unexpected", { status: 599 });
      }),
    );
    const enqueue = (nonce: number) =>
      call(
        "/me/agent-removals",
        "POST",
        { items: [{ sessionId: web.sessionId, request: removalOf(OLD_LOGIN.agentName, nonce) }] },
        phone.token,
      );
    const statuses = async () =>
      (
        await (
          await call("/me/agent-removals", "GET", undefined, phone.token)
        ).json<{
          items: { status: string }[];
        }>()
      ).items.map((item) => item.status);
    const inbox = await inboxOf(web.sessionId);
    // 中继闹钟可能已自行触发；多推几次，跑完为止。
    const settle = async () => {
      for (let step = 0; step < 4; step += 1) await runDurableObjectAlarm(inbox);
    };
    const revoked = async () =>
      (await sessionsSeenByPhone(phone.token)).find((s) => s.sessionId === web.sessionId)
        ?.agentRevokedAt;

    expect((await enqueue(clock.now())).status).toBe(202);
    // 闹钟排在「现在」，可能已在后台自行跑起来：等到落定再断言。
    await settle();
    await vi.waitFor(async () => expect(await statuses()).toEqual(["failed"]), SETTLE_WAIT);
    expect(await revoked()).toBeNull();

    expect((await enqueue(clock.now() + 1)).status).toBe(202);
    await settle();
    await vi.waitFor(async () => expect(await statuses()).toEqual(["failed", "done"]), SETTLE_WAIT);
    await vi.waitFor(async () => expect(await revoked()).toEqual(expect.any(String)), SETTLE_WAIT);
  });

  it("同一把 agent 已在排队 / 提交中：重复提交不再排第二条", async () => {
    const phone = await phoneLogin();
    const web = await (
      await redeem((await pairComputer(phone, OLD_LOGIN)).pairing)
    ).json<Redeemed>();
    const item = (id: string): AgentRemoval => ({
      id,
      sessionId: web.sessionId,
      agentAddress: OLD_LOGIN.agentAddress,
      agentName: OLD_LOGIN.agentName,
      request: removalOf(OLD_LOGIN.agentName, clock.now()),
      status: "queued",
      attempts: 0,
      queuedAt: clock.now(),
    });
    // 两次排队放在同一次 DO 调用里（期间闹钟进不来），只看去重本身。
    const queue = await runInDurableObject(
      await inboxOf(web.sessionId),
      async (inbox: PhoneSignInbox) => {
        await inbox.enqueueRemovals([item("first")]);
        return inbox.enqueueRemovals([item("retry")]);
      },
    );
    expect(queue.map((entry) => entry.id)).toEqual(["first"]);
  });

  it("目标已失效（旧 agent 已不在链上，如被同名的新登录顶替）：核实后直接结束待办，不提交撤销", async () => {
    const phone = await phoneLogin();
    const web = await (
      await redeem((await pairComputer(phone, OLD_LOGIN)).pairing)
    ).json<Redeemed>();
    expect((await call("/auth/session", "DELETE", undefined, web.accessToken)).status).toBe(204);

    const exchange = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const body = JSON.parse(String(init?.body)) as { type?: string };
        if (url.endsWith("/exchange")) {
          exchange();
          return Response.json({ status: "ok", response: { type: "default" } });
        }
        if (url.endsWith("/info") && body.type === "userRole")
          return Response.json({ role: "missing" });
        return new Response("unexpected", { status: 599 });
      }),
    );
    const accepted = await call(
      "/me/agent-removals",
      "POST",
      {
        items: [{ sessionId: web.sessionId, request: removalOf(OLD_LOGIN.agentName, clock.now()) }],
      },
      phone.token,
    );
    expect(accepted.status).toBe(202);
    await runDurableObjectAlarm(await inboxOf(web.sessionId));

    // 闹钟排在「现在」，可能已在后台自行跑起来：等到落定再断言。
    await vi.waitFor(
      async () =>
        expect(
          (await sessionsSeenByPhone(phone.token)).find((s) => s.sessionId === web.sessionId)
            ?.agentRevokedAt,
        ).toEqual(expect.any(String)),
      SETTLE_WAIT,
    );
    expect(exchange).not.toHaveBeenCalled();
  });
});
