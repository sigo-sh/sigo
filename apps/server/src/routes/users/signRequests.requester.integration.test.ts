/**
 * 待签请求发起方的城市 / 同网（SIGLA-2113，ADR-0250 §5）——真 workerd 上打整个 app：
 * GET 按本次请求出口算、WS 按各手机连接接入时的出口逐个算；出口哈希与 IP 不出线。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  app,
  call,
  pairComputer,
  phoneLogin,
  redeem,
  resetUsers,
  runtime,
  SETTLE_WAIT,
  siwe,
  type Redeemed,
} from "./testing/pairingTestKit";

beforeEach(resetUsers);

afterEach(() => {
  vi.restoreAllMocks();
});

const PAYLOAD = { actions: [{ primaryType: "HyperliquidTransaction:Withdraw", amount: "1" }] };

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
  return response.json<{ requestId: string }>();
}

describe("发起电脑的城市 / 同网（SIGLA-2113）", () => {
  const COMPUTER_IP = "203.0.113.7";

  /** 带出口 IP 与 Cloudflare 地理信息打 app（`call` 不带 `cf`）。 */
  function callFrom(
    path: string,
    method: string,
    token: string,
    from: { readonly ip?: string; readonly cf?: Record<string, string> },
    body?: unknown,
    extra: Record<string, string> = {},
  ) {
    const headers: Record<string, string> = { Authorization: "Bearer " + token, ...extra };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (from.ip) headers["CF-Connecting-IP"] = from.ip;
    return app.request(
      new Request("https://api.test/api/user/v1" + path, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        ...(from.cf ? { cf: from.cf } : {}),
      }),
      undefined,
      runtime,
    );
  }

  async function createFromComputer(webToken: string) {
    const response = await callFrom(
      "/me/sign-requests",
      "POST",
      webToken,
      { ip: COMPUTER_IP, cf: { city: "Singapore", country: "SG" } },
      { kind: "withdraw", payload: PAYLOAD },
    );
    expect(response.status).toBe(201);
    return response.json<{ requestId: string }>();
  }

  async function inboxFrom(phoneToken: string, ip?: string) {
    const response = await callFrom("/me/sign-requests", "GET", phoneToken, ip ? { ip } : {});
    expect(response.status).toBe(200);
    return (await response.json<{ items: { initiator: Record<string, unknown> }[] }>()).items;
  }

  it("GET：同一出口 = true、不同出口 = false、手机无 IP = null；线上只有城市与同网，没有 ipHash / IP", async () => {
    const { phone, web } = await pairedWeb();
    await createFromComputer(web.accessToken);

    const same = await inboxFrom(phone.token, COMPUTER_IP);
    expect(same[0]?.initiator).toEqual({
      client: "web",
      deviceLabel: "Chrome on macOS",
      city: "Singapore, SG",
      sameNetwork: true,
    });
    expect((await inboxFrom(phone.token, "198.51.100.9"))[0]?.initiator).toMatchObject({
      sameNetwork: false,
    });
    expect((await inboxFrom(phone.token))[0]?.initiator).toMatchObject({ sameNetwork: null });
    const raw = JSON.stringify(same);
    expect(raw).not.toContain("ipHash");
    expect(raw).not.toContain(COMPUTER_IP);
  });

  it("电脑发起时没有 IP / 地理信息 ⇒ 城市与同网都是 null", async () => {
    const { phone, web } = await pairedWeb();
    await createRequest(web.accessToken);
    expect((await inboxFrom(phone.token, COMPUTER_IP))[0]?.initiator).toMatchObject({
      city: null,
      sameNetwork: null,
    });
  });

  it("WS：新请求按各手机连接接入时的出口逐个算 sameNetwork；客户端自带的出口哈希头不被采信", async () => {
    const { phone, web } = await pairedWeb();
    const anotherPhone = async () =>
      (
        await (
          await call("/auth/session", "POST", await siwe(phone.account))
        ).json<{
          accessToken: string;
        }>()
      ).accessToken;
    const secondToken = await anotherPhone();
    const thirdToken = await anotherPhone();

    async function phoneSocket(
      token: string,
      ip: string | undefined,
      extra: Record<string, string> = {},
    ) {
      const response = await callFrom(
        "/me/sign-requests/socket",
        "GET",
        token,
        ip ? { ip } : {},
        undefined,
        {
          Upgrade: "websocket",
          "Sec-WebSocket-Protocol": `sigla.bearer, ${token}`,
          ...extra,
        },
      );
      expect(response.status).toBe(101);
      const socket = response.webSocket!;
      const frames: { type: string; request?: { initiator: Record<string, unknown> } }[] = [];
      socket.addEventListener("message", (event) => frames.push(JSON.parse(event.data as string)));
      socket.accept();
      return { socket, frames };
    }

    const home = await phoneSocket(phone.token, COMPUTER_IP);
    const away = await phoneSocket(secondToken, "198.51.100.9");
    // 伪造：没有出口 IP 的连接自带出口哈希头，路由必须丢掉它 ⇒ 判定不了（null），而不是拿伪造值去比。
    const forged = await phoneSocket(thirdToken, undefined, { "X-Sigla-Ip-Hash": "forged" });
    await createFromComputer(web.accessToken);

    const pushed = (frames: typeof home.frames) =>
      frames.find((frame) => frame.type === "signRequest")?.request?.initiator;
    await vi.waitFor(() => {
      expect(pushed(home.frames)).toMatchObject({ city: "Singapore, SG", sameNetwork: true });
      expect(pushed(away.frames)).toMatchObject({ city: "Singapore, SG", sameNetwork: false });
      expect(pushed(forged.frames)).toMatchObject({ city: "Singapore, SG", sameNetwork: null });
    }, SETTLE_WAIT);
    expect(JSON.stringify([home.frames, away.frames, forged.frames])).not.toContain("ipHash");
    for (const phoneConnection of [home, away, forged]) phoneConnection.socket.close();
  });
});
