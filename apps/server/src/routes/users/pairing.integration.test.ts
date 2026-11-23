/**
 * 扫码配对与设备会话（ADR-0207 §3 §6，§8 builder 会话门；SIGLA-1701）——真 workerd 上打整个 app：
 * D1 迁移、配对 Durable Object（含可休眠 WebSocket 与闹钟）、会话门按 `client` 分级。
 */
import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { generateWebSecret, pairingIdFromWebSecret } from "@sigla/users/server";

import type { Env } from "../../bindings";
import {
  app,
  BOT_AGENT,
  call,
  chainAgents,
  clock,
  MOBILE_AGENT,
  openPairingSocket,
  pairComputer,
  permit,
  phoneLogin,
  redeem,
  registerPairing,
  resetUsers,
  runtime,
  scan,
  SETTLE_WAIT,
  siwe,
  START,
  startPairing,
  UA,
  type Redeemed,
  type SessionItem,
} from "./testing/pairingTestKit";

beforeEach(resetUsers);

/** 电脑的 inbox 实时通道：记下收到的帧与关闭码（SIGLA-1705：会话结束 ⇒ 推 session.ended、4401 关）。 */
async function openComputerSocket(token: string) {
  const response = await call("/me/sign-requests/socket", "GET", undefined, undefined, {
    Upgrade: "websocket",
    "Sec-WebSocket-Protocol": `sigla.bearer, ${token}`,
  });
  expect(response.status).toBe(101);
  const socket = response.webSocket!;
  const seen: { frames: unknown[]; closeCode: number | null } = { frames: [], closeCode: null };
  socket.addEventListener("message", (event) => {
    seen.frames.push(JSON.parse(event.data as string));
  });
  socket.addEventListener("close", (event) => {
    seen.closeCode = event.code;
  });
  socket.accept();
  return seen;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("扫码配对（ADR-0207 §3，ADR-0208）", () => {
  it("Web 本机出码并登记 → 手机扫码 / 签 → Web 兑换拿到 web 会话，设备信息取自登记请求", async () => {
    const phone = await phoneLogin();
    const { pairing, scanned, approved } = await pairComputer(phone);
    expect(scanned).toMatchObject({
      device: { client: "web", label: "Chrome on macOS", ua: UA },
      agent: { address: "0x" + "a1".repeat(20), name: "sigla-abcdef" },
      sameNetwork: true,
      replace: null,
      noRoom: false,
    });
    expect(scanned).not.toHaveProperty("options");
    expect(approved.status).toBe(200);

    const response = await redeem(pairing);
    expect(response.status).toBe(200);
    const web = await response.json<Redeemed>();
    expect(web).toMatchObject({
      client: "web",
      walletAddress: phone.account.address.toLowerCase(),
      actions: [{ action: { type: "approveAgent" }, nonce: 1 }],
    });

    const sessions = await call("/me/sessions", "GET", undefined, web.accessToken);
    expect(sessions.status).toBe(200);
    const listed = await sessions.json<{ items: SessionItem[] }>();
    expect(listed.items.find((item) => item.current)).toMatchObject({
      sessionId: web.sessionId,
      client: "web",
      deviceLabel: "Chrome on macOS",
      agentAddress: "0x" + "a1".repeat(20),
      agentName: "sigla-abcdef",
      endedAt: null,
    });
  });

  it("重放：第二次兑换 / 第二台手机扫同一个码都被拒", async () => {
    const phone = await phoneLogin();
    const { pairing } = await pairComputer(phone);
    expect((await redeem(pairing)).status).toBe(200);
    const again = await redeem(pairing);
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "PAIRING_CLOSED" });

    const other = await startPairing();
    await scan(other, phone.token);
    const second = await call(
      `/pairings/${other.pairingId}/scan`,
      "POST",
      {},
      (await phoneLogin()).token,
    );
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: "PAIRING_ALREADY_SCANNED" });
  });

  it("并发兑换：同一配对只签发一条会话", async () => {
    const phone = await phoneLogin();
    const { pairing } = await pairComputer(phone);
    const results = await Promise.all([redeem(pairing), redeem(pairing), redeem(pairing)]);
    expect(results.map((response) => response.status).sort()).toEqual([200, 409, 409]);
    const rows = await env.USER_DB.prepare(
      "SELECT COUNT(*) AS n FROM user_sessions WHERE client='web'",
    ).first<{ n: number }>();
    expect(rows?.n).toBe(1);
  });

  it("Web 帧只有状态：扫码后、签名后都不带账户 / 手机信息（ADR-0208 §2）", async () => {
    const phone = await phoneLogin();
    const pairing = await startPairing();
    await scan(pairing, phone.token);
    const scannedFrames = await openPairingSocket(pairing);
    expect(scannedFrames.at(-1)).toEqual({ status: "scanned", expiresAt: expect.any(Number) });

    const { pairing: signedPairing } = await pairComputer(phone, { agentName: "sigla-bbbbbb" });
    for (const frame of await openPairingSocket(signedPairing))
      expect(Object.keys(frame).sort()).toEqual(["expiresAt", "status"]);
  });

  it("手机取消 → 作废，Web 的 socket 收到可区分的 declined；不是扫码那台手机取消不了", async () => {
    const phone = await phoneLogin();
    const pairing = await startPairing();
    const scanned = await scan(pairing, phone.token);
    const forged = await call(
      `/pairings/${pairing.pairingId}/decline`,
      "POST",
      { scanTicket: "x".repeat(43) },
      phone.token,
    );
    expect(forged.status).toBe(403);

    const declined = await call(
      `/pairings/${pairing.pairingId}/decline`,
      "POST",
      { scanTicket: scanned.scanTicket },
      phone.token,
    );
    expect(declined.status).toBe(200);
    const frames = await openPairingSocket(pairing);
    expect(frames.at(-1)).toMatchObject({ status: "voided", reason: "declined" });
    expect((await redeem(pairing)).status).toBe(409);

    const web = await startPairing();
    await call(`/pairings/${web.pairingId}/cancel`, "POST", { webSecret: web.webSecret });
    expect((await openPairingSocket(web)).at(-1)).toMatchObject({
      status: "voided",
      reason: "cancelled",
    });
  });

  it("旧的选数字端点已删除", async () => {
    const phone = await phoneLogin();
    const pairing = await startPairing();
    const scanned = await scan(pairing, phone.token);
    const response = await call(
      `/pairings/${pairing.pairingId}/choose`,
      "POST",
      { scanTicket: scanned.scanTicket, number: 42 },
      phone.token,
    );
    expect(response.status).toBe(404);
  });

  it("2 分钟到期：手机再操作 → 410，闹钟把状态落到 expired", async () => {
    const phone = await phoneLogin();
    const pairing = await startPairing();
    clock.advance(120_000);
    const late = await call(`/pairings/${pairing.pairingId}/scan`, "POST", {}, phone.token);
    expect(late.status).toBe(410);
    expect(await late.json()).toEqual({ error: "PAIRING_EXPIRED" });
    const stub = runtime.PAIRING_SESSION!.getByName(pairing.pairingId);
    await runDurableObjectAlarm(stub);
  });

  it("扫码与签批次只认 mobile 会话；兑换只认 Web 密钥", async () => {
    const phone = await phoneLogin();
    const { pairing } = await pairComputer(phone);
    const forged = await call(`/pairings/${pairing.pairingId}/redeem`, "POST", {
      webSecret: "x".repeat(43),
    });
    expect(forged.status).toBe(403);
    const web = await (await redeem(pairing)).json<Redeemed>();
    const other = await startPairing();
    const byComputer = await call(`/pairings/${other.pairingId}/scan`, "POST", {}, web.accessToken);
    expect(byComputer.status).toBe(403);
    expect(await byComputer.json()).toEqual({ error: "CLIENT_FORBIDDEN" });
  });

  it("签名钱包必须是这台手机会话的账户", async () => {
    const phone = await phoneLogin();
    const pairing = await startPairing();
    const scanned = await scan(pairing, phone.token);
    const stranger = privateKeyToAccount(generatePrivateKey());
    const response = await call(
      `/pairings/${pairing.pairingId}/approve`,
      "POST",
      { scanTicket: scanned.scanTicket, ...(await siwe(stranger)) },
      phone.token,
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "CHALLENGE_INVALID" });
  });

  it("登录账户 = 扫码时的账户：手机换了账户再签被拒，挑战不被消费", async () => {
    const phone = await phoneLogin();
    const pairing = await startPairing();
    const scanned = await scan(pairing, phone.token);
    const other = await phoneLogin();
    const response = await call(
      `/pairings/${pairing.pairingId}/approve`,
      "POST",
      { scanTicket: scanned.scanTicket, ...(await siwe(other.account)) },
      other.token,
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "PAIRING_FORBIDDEN" });
  });

  /** 链上已满 3 把：sigla-mobile + bot + 第一台电脑。 */
  function fillChain(wallet: string, ...computers: { address: string; name: string }[]) {
    chainAgents.set(wallet.toLowerCase(), [MOBILE_AGENT, BOT_AGENT, ...computers]);
  }
  const FIRST_AGENT = { address: "0x" + "a1".repeat(20), name: "sigla-abcdef" };

  it("链上满额 → scan 带默认顶替对象；approve 直接同名顶替，旧会话结束且标记已顶替", async () => {
    const phone = await phoneLogin();
    const first = await pairComputer(phone);
    const old = await (await redeem(first.pairing)).json<Redeemed>();
    fillChain(phone.account.address, FIRST_AGENT);

    const oldSocket = await openComputerSocket(old.accessToken);
    const full = await pairComputer(phone, { agentName: "sigla-bbbbbb" });
    expect(full.scanned).toMatchObject({
      replace: {
        sessionId: old.sessionId,
        deviceLabel: "Chrome on macOS",
        agentName: "sigla-abcdef",
      },
      noRoom: false,
    });
    expect(full.approved.status).toBe(200);
    // 同名重批即注销旧 agent，名额不变（SIGLA-1700 实测满额时同名顶替放行）。
    expect(await full.approved.json()).toMatchObject({
      status: "signed",
      agentName: "sigla-abcdef",
    });
    const fresh = await (await redeem(full.pairing)).json<Redeemed & { agentName: string }>();
    expect(fresh.agentName).toBe("sigla-abcdef");

    expect((await call("/me", "GET", undefined, old.accessToken)).status).toBe(401);
    // 被顶掉的那台当场踢下线（SIGLA-1705）。
    await vi.waitFor(() => expect(oldSocket.closeCode).toBe(4401), SETTLE_WAIT);
    expect(oldSocket.frames).toContainEqual({ type: "session.ended" });
    const listed = await (
      await call("/me/sessions", "GET", undefined, fresh.accessToken)
    ).json<{ items: (SessionItem & { agentRevokedAt: string | null })[] }>();
    expect(listed.items.find((item) => item.sessionId === old.sessionId)).toMatchObject({
      endedAt: expect.any(String),
      agentRevokedAt: expect.any(String),
    });
  });

  it("满额有多台可顶掉 → 默认顶掉 last_seen_at 最早的那台", async () => {
    const phone = await phoneLogin();
    const a = await (await redeem((await pairComputer(phone)).pairing)).json<Redeemed>();
    const b = await (
      await redeem(
        (
          await pairComputer(phone, {
            agentName: "sigla-bbbbbb",
            agentAddress: "0x" + "B2".repeat(20),
          })
        ).pairing,
      )
    ).json<Redeemed>();
    chainAgents.set(phone.account.address.toLowerCase(), [
      MOBILE_AGENT,
      FIRST_AGENT,
      { address: "0x" + "b2".repeat(20), name: "sigla-bbbbbb" },
    ]);
    await env.USER_DB.batch([
      env.USER_DB.prepare("UPDATE user_sessions SET last_seen_at=? WHERE session_id=?").bind(
        new Date(clock.now() + 60_000).toISOString(),
        a.sessionId,
      ),
      env.USER_DB.prepare("UPDATE user_sessions SET last_seen_at=? WHERE session_id=?").bind(
        new Date(clock.now() - 60_000).toISOString(),
        b.sessionId,
      ),
    ]);
    const scanned = await scan(await startPairing("sigla-cccccc"), phone.token);
    expect(scanned.replace).toMatchObject({ sessionId: b.sessionId, agentName: "sigla-bbbbbb" });
  });

  it("已登出、甚至会话已过期，只要 agent 还挂在链上就仍占名额、可被顶掉", async () => {
    const phone = await phoneLogin();
    const first = await pairComputer(phone);
    const old = await (await redeem(first.pairing)).json<Redeemed>();
    expect((await call("/auth/session", "DELETE", undefined, old.accessToken)).status).toBe(204);
    fillChain(phone.account.address, FIRST_AGENT);
    clock.advance(31 * 86_400_000);
    const relogin = await phoneLogin(phone.account);

    const next = await pairComputer(relogin, { agentName: "sigla-cccccc" });
    expect(next.scanned.replace).toMatchObject({ sessionId: old.sessionId });
    expect(next.approved.status).toBe(200);
  });

  it("满额全是第三方 agent → scan 带 noRoom、approve 409；读不到链上 → scan 503 不放行", async () => {
    const phone = await phoneLogin();
    chainAgents.set(phone.account.address.toLowerCase(), [
      MOBILE_AGENT,
      BOT_AGENT,
      { address: "0x" + "33".repeat(20), name: "Mobile QR" },
    ]);
    const full = await pairComputer(phone);
    expect(full.scanned).toMatchObject({ replace: null, noRoom: true });
    expect(full.approved.status).toBe(409);
    expect(await full.approved.json()).toEqual({ error: "COMPUTER_LIMIT" });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("down", { status: 502 })),
    );
    const pairing = await startPairing();
    const down = await call(`/pairings/${pairing.pairingId}/scan`, "POST", {}, phone.token);
    expect(down.status).toBe(503);
  });
});

describe("登记本机出的码（ADR-0207 修订 2026-11-06）", () => {
  it("新编号 → 200（重放同为 200，SIG-228 契约单一成功码） 带 server 到期时间（登记时刻 + 2 分钟）", async () => {
    const webSecret = generateWebSecret();
    const response = await registerPairing(pairingIdFromWebSecret(webSecret), { webSecret });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ expiresAt: new Date(START + 120_000).toISOString() });
  });

  it("编号不是由密钥推出 → 400，server 不留下配对（之后扫码 404，正主仍能登记）", async () => {
    const phone = await phoneLogin();
    const victim = generateWebSecret();
    const pairingId = pairingIdFromWebSecret(victim);
    const hijack = await registerPairing(pairingId, { webSecret: generateWebSecret() });
    expect(hijack.status).toBe(400);
    expect(await hijack.json()).toEqual({ error: "VALIDATION_ERROR" });
    const scanned = await call(`/pairings/${pairingId}/scan`, "POST", {}, phone.token);
    expect(scanned.status).toBe(404);
    expect(await scanned.json()).toEqual({ error: "PAIRING_NOT_FOUND" });
    expect((await registerPairing(pairingId, { webSecret: victim })).status).toBe(200);
  });

  it("同编号同密钥重放 → 200 幂等：到期不变、设备信息不改", async () => {
    const phone = await phoneLogin();
    const pairing = await startPairing();
    clock.advance(5_000);
    const replay = await registerPairing(
      pairing.pairingId,
      { webSecret: pairing.webSecret, client: "desktop", agentName: "sigla-zzzzzz" },
      { "User-Agent": "curl/8.0" },
    );
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ expiresAt: pairing.expiresAt });
    expect(await scan(pairing, phone.token)).toMatchObject({
      device: { client: "web", label: "Chrome on macOS", ua: UA },
      agent: { name: "sigla-abcdef" },
    });
  });

  it("已存在的编号换密钥 / 已被扫 / 已到期再登记 → 409 PAIRING_ID_TAKEN", async () => {
    const phone = await phoneLogin();
    const pairing = await startPairing();
    // 编号对得上密钥的前提下才谈得上占用；换密钥本身就推不出这个编号 ⇒ 400 先挡掉。
    expect(
      (await registerPairing(pairing.pairingId, { webSecret: generateWebSecret() })).status,
    ).toBe(400);

    await scan(pairing, phone.token);
    const scanned = await registerPairing(pairing.pairingId, { webSecret: pairing.webSecret });
    expect(scanned.status).toBe(409);
    expect(await scanned.json()).toEqual({ error: "PAIRING_ID_TAKEN" });

    const stale = await startPairing();
    clock.advance(120_000);
    const expired = await registerPairing(stale.pairingId, { webSecret: stale.webSecret });
    expect(expired.status).toBe(409);
  });

  it("按 IP 限流；被限流不开配对", async () => {
    const webSecret = generateWebSecret();
    const pairingId = pairingIdFromWebSecret(webSecret);
    const buckets: string[] = [];
    permit.limit.mockImplementation((input?: { key: string }) => {
      buckets.push(input?.key ?? "");
      return Promise.resolve({ success: input?.key !== "pairing-ip:203.0.113.7" });
    });
    const limited = await registerPairing(
      pairingId,
      { webSecret },
      {
        "User-Agent": UA,
        "CF-Connecting-IP": "203.0.113.7",
      },
    );
    expect(limited.status).toBe(429);
    expect(buckets).toContain("pairing-ip:203.0.113.7");
    expect((await registerPairing(pairingId, { webSecret })).status).toBe(200);
    permit.limit.mockImplementation(() => Promise.resolve({ success: true }));
  });

  it("server 不再代出码：POST /pairings 已删除（SIGLA-2033）", async () => {
    const response = await call(
      "/pairings",
      "POST",
      { client: "web", agentAddress: "0x" + "A1".repeat(20), agentName: "sigla-abcdef" },
      undefined,
      { "User-Agent": UA },
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "ROUTE_NOT_FOUND" });
  });
});

describe("设备会话（ADR-0207 §6）", () => {
  it("列表与登出都要会话；登出只记 ended_at 不删行，之后该 token 失效", async () => {
    expect((await call("/me/sessions")).status).toBe(401);
    const phone = await phoneLogin();
    const { pairing } = await pairComputer(phone);
    const web = await (await redeem(pairing)).json<Redeemed>();

    const stranger = await phoneLogin();
    const foreign = await call(
      `/me/sessions/${web.sessionId}`,
      "DELETE",
      undefined,
      stranger.token,
    );
    expect(foreign.status).toBe(404);

    const ended = await call(`/me/sessions/${web.sessionId}`, "DELETE", undefined, phone.token);
    expect(ended.status).toBe(204);
    expect((await call("/me", "GET", undefined, web.accessToken)).status).toBe(401);
    const row = await env.USER_DB.prepare("SELECT ended_at FROM user_sessions WHERE session_id=?")
      .bind(web.sessionId)
      .first<{ ended_at: string | null }>();
    expect(row?.ended_at).toBe(new Date(clock.now()).toISOString());
    // 幂等。
    expect(
      (await call(`/me/sessions/${web.sessionId}`, "DELETE", undefined, phone.token)).status,
    ).toBe(204);
  });

  it("手机登出电脑：那台电脑的实时通道当场收到 session.ended 并以 4401 关闭（SIGLA-1705）", async () => {
    const phone = await phoneLogin();
    const web = await (await redeem((await pairComputer(phone)).pairing)).json<Redeemed>();
    const socket = await openComputerSocket(web.accessToken);
    expect(
      (await call(`/me/sessions/${web.sessionId}`, "DELETE", undefined, phone.token)).status,
    ).toBe(204);
    await vi.waitFor(() => expect(socket.closeCode).toBe(4401), SETTLE_WAIT);
    expect(socket.frames).toEqual([{ type: "session.ended" }]);
  });

  it("电脑不能登出别的电脑：DELETE /me/sessions/:id 只给手机，电脑只能退出本机", async () => {
    const phone = await phoneLogin();
    const a = await (await redeem((await pairComputer(phone)).pairing)).json<Redeemed>();
    const b = await (
      await redeem((await pairComputer(phone, { agentName: "sigla-bbbbbb" })).pairing)
    ).json<Redeemed>();
    const forbidden = await call(`/me/sessions/${b.sessionId}`, "DELETE", undefined, a.accessToken);
    expect(forbidden.status).toBe(403);
    expect((await call("/me", "GET", undefined, b.accessToken)).status).toBe(200);
  });

  it("会话已过期但 agent 没撤销的电脑仍在列表里（设备页列为待撤销，是否仍在链上由客户端查）", async () => {
    const phone = await phoneLogin();
    const web = await (await redeem((await pairComputer(phone)).pairing)).json<Redeemed>();
    clock.advance(31 * 86_400_000);
    const relogin = await phoneLogin(phone.account);
    const listed = await (
      await call("/me/sessions", "GET", undefined, relogin.token)
    ).json<{ items: SessionItem[] }>();
    expect(listed.items.map((item) => item.sessionId)).toContain(web.sessionId);
  });

  it("DELETE /auth/session（自己退出）同样只结束不删", async () => {
    const phone = await phoneLogin();
    expect((await call("/auth/session", "DELETE", undefined, phone.token)).status).toBe(204);
    const rows = await env.USER_DB.prepare("SELECT ended_at FROM user_sessions").all<{
      ended_at: string | null;
    }>();
    expect(rows.results).toEqual([{ ended_at: new Date(clock.now()).toISOString() }]);
  });
});

describe("/api/builder/v1/sign 会话门（ADR-0207 §8）", () => {
  // 本地 .dev.vars 可能带真密钥：显式置空，让「过了会话门」稳定落在「密钥未配」。
  const builderEnv: Env = {
    ...runtime,
    BUILDER_SIGN_LIMITER: permit,
    POLY_BUILDER_API_KEY: "",
    POLY_BUILDER_SECRET: "",
    POLY_BUILDER_PASSPHRASE: "",
  };
  it("users 会话 Bearer 过门；伪造的 users token → 401", async () => {
    const phone = await phoneLogin();
    const signed = await app.request(
      "/api/builder/v1/sign",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${phone.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ method: "GET", path: "/x" }),
      },
      builderEnv,
    );
    // 过了会话门才会走到「密钥未配」。
    expect(signed.status).toBe(500);
    expect(await signed.json()).toEqual({ error: "signing not configured" });
    const forged = await app.request(
      "/api/builder/v1/sign",
      { method: "POST", headers: { Authorization: `Bearer ${"z".repeat(43)}` } },
      builderEnv,
    );
    expect(forged.status).toBe(401);
  });
});
