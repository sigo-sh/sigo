/**
 * 手机待签请求与设备 agent 撤销中继（ADR-0207 §2 §6；SIGLA-1701）——真 workerd 上打整个 app：
 * inbox Durable Object（先签者胜 / 过期 / 会话绑定 / 实时通道）与撤销中继的闹钟推进。
 */
import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { parseSignature } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  siwe,
  type Redeemed,
} from "./testing/pairingTestKit";

beforeEach(resetUsers);

/** payload 契约 `{ actions }`：server 只卡形状，内容原样中继。 */
const PAYLOAD = { actions: [{ primaryType: "HyperliquidTransaction:Withdraw", amount: "1" }] };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("手机待签请求（ADR-0207 §2）", () => {
  async function pairedWeb() {
    const phone = await phoneLogin();
    const { pairing } = await pairComputer(phone);
    const web = await (await redeem(pairing)).json<Redeemed>();
    return { phone, web };
  }

  async function createRequest(webToken: string) {
    const response = await call(
      "/me/sign-requests",
      "POST",
      { kind: "withdraw", payload: PAYLOAD },
      webToken,
    );
    expect(response.status).toBe(201);
    return response.json<{ requestId: string; status: string }>();
  }

  it("电脑发起 → 手机拉到 → 手机签 → 发起会话取回签名", async () => {
    const { phone, web } = await pairedWeb();
    const created = await createRequest(web.accessToken);
    expect(created.status).toBe("pending");

    const inbox = await (
      await call("/me/sign-requests", "GET", undefined, phone.token)
    ).json<{
      items: { requestId: string; payload: unknown; initiator: unknown }[];
    }>();
    expect(inbox.items).toEqual([
      expect.objectContaining({
        requestId: created.requestId,
        payload: PAYLOAD,
        initiator: { client: "web", deviceLabel: "Chrome on macOS", city: null, sameNetwork: null },
      }),
    ]);

    const signed = await call(
      `/me/sign-requests/${created.requestId}/signature`,
      "POST",
      { signatures: [SIG] },
      phone.token,
    );
    expect(signed.status).toBe(200);
    const result = await call(
      `/me/sign-requests/${created.requestId}`,
      "GET",
      undefined,
      web.accessToken,
    );
    expect(await result.json()).toMatchObject({ status: "signed", signatures: [SIG] });
  });

  it("先签者胜：第二台手机的签名 409 且不覆盖", async () => {
    const { phone, web } = await pairedWeb();
    const created = await createRequest(web.accessToken);
    const secondPhone = await call("/auth/session", "POST", await siwe(phone.account));
    const secondToken = (await secondPhone.json<{ accessToken: string }>()).accessToken;
    expect(
      (
        await call(
          `/me/sign-requests/${created.requestId}/signature`,
          "POST",
          { signatures: [SIG] },
          phone.token,
        )
      ).status,
    ).toBe(200);
    const late = await call(
      `/me/sign-requests/${created.requestId}/signature`,
      "POST",
      { signatures: [{ ...SIG, v: 28 }] },
      secondToken,
    );
    expect(late.status).toBe(409);
    const result = await call(
      `/me/sign-requests/${created.requestId}`,
      "GET",
      undefined,
      web.accessToken,
    );
    expect(await result.json()).toMatchObject({ signatures: [SIG] });
  });

  it("签名条数必须与 payload.actions 一致；payload 不合契约直接 400", async () => {
    const { phone, web } = await pairedWeb();
    const bad = await call(
      "/me/sign-requests",
      "POST",
      { kind: "withdraw", payload: { action: { type: "withdraw3" } } },
      web.accessToken,
    );
    expect(bad.status).toBe(400);
    const created = await createRequest(web.accessToken);
    const mismatch = await call(
      `/me/sign-requests/${created.requestId}/signature`,
      "POST",
      { signatures: [SIG, SIG] },
      phone.token,
    );
    expect(mismatch.status).toBe(400);
    expect(await mismatch.json()).toEqual({ error: "SIGN_REQUEST_MISMATCH" });
  });

  it("按 client 分级：手机不能发起，电脑不能签，别的会话读不到结果", async () => {
    const { phone, web } = await pairedWeb();
    const byPhone = await call(
      "/me/sign-requests",
      "POST",
      { kind: "withdraw", payload: PAYLOAD },
      phone.token,
    );
    expect(byPhone.status).toBe(403);
    const created = await createRequest(web.accessToken);
    const byWeb = await call(
      `/me/sign-requests/${created.requestId}/signature`,
      "POST",
      { signatures: [SIG] },
      web.accessToken,
    );
    expect(byWeb.status).toBe(403);
    const peek = await call(
      `/me/sign-requests/${created.requestId}`,
      "GET",
      undefined,
      phone.token,
    );
    expect(peek.status).toBe(403);
  });

  it("2 分钟过期后签名 → 410", async () => {
    const { phone, web } = await pairedWeb();
    const created = await createRequest(web.accessToken);
    clock.advance(120_000);
    const late = await call(
      `/me/sign-requests/${created.requestId}/signature`,
      "POST",
      { signatures: [SIG] },
      phone.token,
    );
    expect(late.status).toBe(410);
    expect(await (await call("/me/sign-requests", "GET", undefined, phone.token)).json()).toEqual({
      items: [],
    });
  });

  it("发起会话登出 → 它的待签作废，手机签不了", async () => {
    const { phone, web } = await pairedWeb();
    const created = await createRequest(web.accessToken);
    expect((await call("/auth/session", "DELETE", undefined, web.accessToken)).status).toBe(204);
    const late = await call(
      `/me/sign-requests/${created.requestId}/signature`,
      "POST",
      { signatures: [SIG] },
      phone.token,
    );
    expect(late.status).toBe(409);
  });

  it("手机前台实时通道：子协议带 Bearer，新请求推到手机 socket", async () => {
    const { phone, web } = await pairedWeb();
    const response = await call("/me/sign-requests/socket", "GET", undefined, undefined, {
      Upgrade: "websocket",
      "Sec-WebSocket-Protocol": `sigla.bearer, ${phone.token}`,
    });
    expect(response.status).toBe(101);
    const socket = response.webSocket!;
    const frames: Record<string, unknown>[] = [];
    socket.addEventListener("message", (event) => frames.push(JSON.parse(event.data as string)));
    socket.accept();
    const created = await createRequest(web.accessToken);
    await vi.waitFor(
      () =>
        expect(frames).toContainEqual(
          expect.objectContaining({
            type: "signRequest",
            request: expect.objectContaining({ requestId: created.requestId }),
          }),
        ),
      SETTLE_WAIT,
    );
    socket.close();
  });
});

describe("设备 agent 撤销中继（ADR-0207 §6）", () => {
  it("只收撤销本人电脑 agent 的 approveAgent，串行提交并轮询 userRole 到 missing 后结束会话", async () => {
    const phone = await phoneLogin();
    const { pairing } = await pairComputer(phone);
    const web = await (await redeem(pairing)).json<Redeemed>();
    const removal = {
      action: {
        type: "approveAgent",
        signatureChainId: "0x66eee",
        hyperliquidChain: "Testnet",
        agentAddress: "0x" + "de".repeat(20),
        agentName: "sigla-abcdef",
        nonce: 9,
      },
      nonce: 9,
      signature: SIG,
    };
    const bogus = await call(
      "/me/agent-removals",
      "POST",
      {
        items: [
          {
            sessionId: web.sessionId,
            request: { ...removal, action: { ...removal.action, type: "withdraw3" } },
          },
        ],
      },
      phone.token,
    );
    expect(bogus.status).toBe(400);
    const byWeb = await call(
      "/me/agent-removals",
      "POST",
      { items: [{ sessionId: web.sessionId, request: removal }] },
      web.accessToken,
    );
    expect(byWeb.status).toBe(403);

    // 旧 agent 在撤销提交前一直在链上（中继先核实目标还在，SIGLA-1710），提交后才变 missing。
    let submitted = false;
    const hl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (url.endsWith("/exchange")) {
        submitted = true;
        return Response.json({ status: "ok", response: { type: "default" } });
      }
      if (url.endsWith("/info") && body["type"] === "userRole")
        return Response.json({ role: submitted ? "missing" : "agent" });
      return new Response("unexpected", { status: 599 });
    });
    vi.stubGlobal("fetch", hl);
    const accepted = await call(
      "/me/agent-removals",
      "POST",
      { items: [{ sessionId: web.sessionId, request: removal }] },
      phone.token,
    );
    expect(accepted.status).toBe(202);

    const inbox = runtime.PHONE_SIGN_INBOX!.getByName(
      (await env.USER_DB.prepare("SELECT user_id FROM user_sessions WHERE session_id=?")
        .bind(web.sessionId)
        .first<{ user_id: string }>())!.user_id,
    );
    await runDurableObjectAlarm(inbox); // 提交 /exchange
    await runDurableObjectAlarm(inbox); // 轮询 userRole → missing
    expect(hl).toHaveBeenCalledWith(
      "https://api.hyperliquid-testnet.xyz/exchange",
      expect.objectContaining({ body: JSON.stringify(removal) }),
    );
    const progress = await (
      await call("/me/agent-removals", "GET", undefined, phone.token)
    ).json<{
      items: { status: string }[];
    }>();
    expect(progress.items).toEqual([expect.objectContaining({ status: "done" })]);
    expect((await call("/me", "GET", undefined, web.accessToken)).status).toBe(401);
  });
});

describe("全部登出的串行中继（ADR-0207 §6，SIGLA-1705）", () => {
  it("两台电脑一次排队：前一条轮到 userRole = missing 之前不提交下一条；每条确认后那台电脑当场被踢", async () => {
    const phone = await phoneLogin();
    const a = await (await redeem((await pairComputer(phone)).pairing)).json<Redeemed>();
    const b = await (
      await redeem(
        (
          await pairComputer(phone, {
            agentName: "sigla-bbbbbb",
            agentAddress: "0x" + "b2".repeat(20),
          })
        ).pairing,
      )
    ).json<Redeemed>();
    const removal = (agentName: string, nonce: number) => ({
      action: {
        type: "approveAgent",
        signatureChainId: "0x66eee",
        hyperliquidChain: "Testnet",
        agentAddress: "0x" + "de".repeat(20),
        agentName: `${agentName} valid_until 1790000600000`,
        nonce,
      },
      nonce,
      signature: SIG,
    });
    const socket = await call("/me/sign-requests/socket", "GET", undefined, undefined, {
      Upgrade: "websocket",
      "Sec-WebSocket-Protocol": `sigla.bearer, ${b.accessToken}`,
    });
    let bClosed: number | null = null;
    socket.webSocket!.addEventListener("close", (event) => {
      bClosed = event.code;
    });
    socket.webSocket!.accept();

    const log: string[] = [];
    let firstGone = false;
    // 每把旧 agent 在自己的撤销提交前一直在链上（中继先核实目标还在，SIGLA-1710），提交后才变 missing。
    const submitted = new Set<string>();
    const nameOf = (user: string) =>
      user.toLowerCase() === "0x" + "a1".repeat(20) ? "sigla-abcdef" : "sigla-bbbbbb";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (url.endsWith("/exchange")) {
          const action = body["action"] as { agentName: string };
          log.push(`exchange ${action.agentName.split(" ")[0]}`);
          submitted.add(action.agentName.split(" ")[0] ?? "");
          // HL 同账户只允许一个 removal 在途：第一条没确认就提第二条视为违规。
          if (action.agentName.startsWith("sigla-bbbbbb") && !firstGone)
            return Response.json({ status: "err", response: "removal in flight" });
          return Response.json({ status: "ok", response: { type: "default" } });
        }
        if (url.endsWith("/info") && body["type"] === "userRole") {
          log.push(`role ${String(body["user"])}`);
          const gone = submitted.has(nameOf(String(body["user"])));
          if (gone && body["user"] === "0x" + "a1".repeat(20)) firstGone = true;
          return Response.json({ role: gone ? "missing" : "agent" });
        }
        return new Response("unexpected", { status: 599 });
      }),
    );
    const accepted = await call(
      "/me/agent-removals",
      "POST",
      {
        items: [
          { sessionId: a.sessionId, request: removal("sigla-abcdef", 1) },
          { sessionId: b.sessionId, request: removal("sigla-bbbbbb", 2) },
        ],
      },
      phone.token,
    );
    expect(accepted.status).toBe(202);
    const inbox = runtime.PHONE_SIGN_INBOX!.getByName(
      (await env.USER_DB.prepare("SELECT user_id FROM user_sessions WHERE session_id=?")
        .bind(a.sessionId)
        .first<{ user_id: string }>())!.user_id,
    );
    // 按条件推进中继：每拍 alarm 后看进度，全部 done 为止。不按固定拍数——上一拍里的确认（role 查询）在负载下可能还没
    // 落盘、下一拍就成了空拍（SIGLA-2321）；顺序与「确认在前」由下面的日志断言守。
    await vi.waitFor(async () => {
      await runDurableObjectAlarm(inbox);
      const progress = await (
        await call("/me/agent-removals", "GET", undefined, phone.token)
      ).json<{ items: { sessionId: string; status: string }[] }>();
      expect(progress.items.map((item) => [item.sessionId, item.status])).toEqual([
        [a.sessionId, "done"],
        [b.sessionId, "done"],
      ]);
    }, SETTLE_WAIT);
    expect(log.filter((line) => line.startsWith("exchange"))).toEqual([
      "exchange sigla-abcdef",
      "exchange sigla-bbbbbb",
    ]);
    expect(log.indexOf("exchange sigla-bbbbbb")).toBeGreaterThan(
      log.findIndex((line) => line.startsWith("role")),
    );
    expect((await call("/me", "GET", undefined, a.accessToken)).status).toBe(401);
    expect((await call("/me", "GET", undefined, b.accessToken)).status).toBe(401);
    await vi.waitFor(() => expect(bClosed).toBe(4401), SETTLE_WAIT);
  });
});

describe("配对电脑续期（ADR-0207 §5）", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const NEW_AGENT = `0x${"c3".repeat(20)}` as const;

  function renewTypedData(agentName: string, validUntil: number) {
    return {
      domain: {
        name: "HyperliquidSignTransaction",
        version: "1",
        chainId: 421614,
        verifyingContract: "0x0000000000000000000000000000000000000000",
      },
      types: {
        "HyperliquidTransaction:ApproveAgent": [
          { name: "hyperliquidChain", type: "string" },
          { name: "agentAddress", type: "address" },
          { name: "agentName", type: "string" },
          { name: "nonce", type: "uint64" },
        ],
      },
      primaryType: "HyperliquidTransaction:ApproveAgent",
      message: {
        hyperliquidChain: "Testnet",
        agentAddress: NEW_AGENT,
        agentName: `${agentName} valid_until ${validUntil}`,
        nonce: clock.now(),
      },
    } as const;
  }

  async function signedRenewal(options: { agentName?: string; validUntil?: number } = {}) {
    const phone = await phoneLogin();
    const { pairing } = await pairComputer(phone);
    const web = await (await redeem(pairing)).json<Redeemed>();
    const typedData = renewTypedData(
      options.agentName ?? "sigla-abcdef",
      options.validUntil ?? clock.now() + 30 * DAY,
    );
    const created = await (
      await call(
        "/me/sign-requests",
        "POST",
        { kind: "renew", payload: { actions: [typedData] } },
        web.accessToken,
      )
    ).json<{ requestId: string }>();
    // JSON 线格式里 nonce 是 number（HL 原样）；viem 的 uint64 类型要 bigint，签名结果相同。
    const signature = parseSignature(await phone.account.signTypedData(typedData as never));
    const signed = await call(
      `/me/sign-requests/${created.requestId}/signature`,
      "POST",
      { signatures: [{ r: signature.r, s: signature.s, v: Number(signature.v) }] },
      phone.token,
    );
    expect(signed.status).toBe(200);
    return { phone, web, requestId: created.requestId };
  }

  it("凭手机签的 renew 请求续 30 天并换上新 agent 地址", async () => {
    const { web, requestId } = await signedRenewal();
    clock.advance(60_000);
    const response = await call(
      "/me/sessions/current/renewal",
      "POST",
      { requestId },
      web.accessToken,
    );
    expect(response.status).toBe(200);
    const renewed = await response.json<{ expiresAt: string; agentAddress: string }>();
    expect(renewed.agentAddress).toBe(NEW_AGENT);
    const row = await env.USER_DB.prepare(
      "SELECT agent_address, expires_at FROM user_sessions WHERE session_id=?",
    )
      .bind(web.sessionId)
      .first<{ agent_address: string; expires_at: string }>();
    expect(row).toEqual({ agent_address: NEW_AGENT, expires_at: renewed.expiresAt });
  });

  it("名字不是本会话的 agent 名 / 有效期不是 30 天 → 409，会话不动", async () => {
    for (const options of [{ agentName: "sigla-zzzzzz" }, { validUntil: clock.now() + 60 * DAY }]) {
      const { web, requestId } = await signedRenewal(options);
      const response = await call(
        "/me/sessions/current/renewal",
        "POST",
        { requestId },
        web.accessToken,
      );
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "RENEWAL_INVALID" });
    }
  });

  it("签名者不是会话钱包 → 409；手机会话不能续电脑", async () => {
    const { web, phone } = await signedRenewal();
    const forged = await (
      await call(
        "/me/sign-requests",
        "POST",
        {
          kind: "renew",
          payload: { actions: [renewTypedData("sigla-abcdef", clock.now() + 30 * DAY)] },
        },
        web.accessToken,
      )
    ).json<{ requestId: string }>();
    await call(
      `/me/sign-requests/${forged.requestId}/signature`,
      "POST",
      { signatures: [SIG] },
      phone.token,
    );
    const response = await call(
      "/me/sessions/current/renewal",
      "POST",
      { requestId: forged.requestId },
      web.accessToken,
    );
    expect(response.status).toBe(409);
    const byPhone = await call(
      "/me/sessions/current/renewal",
      "POST",
      { requestId: forged.requestId },
      phone.token,
    );
    expect(byPhone.status).toBe(403);
  });
});
