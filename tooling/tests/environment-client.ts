// 设备经中继访问环境的 Node 侧客户端：与 Web 的 relay-api 走同一条端到端加密隧道（relay-tunnel），
// 但每个请求的路径、请求体与 AccessSession 都由测试直接控制，用来构造重放、错 aud、错 cnf 等被拒场景。
import {
  openBrowserChannel,
  TunnelSocket,
  waitForTunnel,
} from "../../packages/relay-tunnel/src/index.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface EnvironmentTarget {
  service: URL;
  webOrigin: string;
  environmentId: string;
  /** 环境公钥（EnvironmentLink 登记的 raw 公钥 base64url），用来核对环境的问候签名。 */
  pin: string;
  /** 账号 JWT（`GET /api/auth/token`），中继据此放行浏览器隧道。 */
  accountToken: string;
}

export interface EnvironmentReply {
  status: number;
  /** 环境在加密响应头里下发的 AccessSession；null 表示清除，undefined 表示未变化。 */
  session: string | null | undefined;
  body: unknown;
}

/** 发一次隧道请求（一条 WebSocket 一个请求），读完整个响应。 */
export async function environmentRequest(
  target: EnvironmentTarget,
  path: string,
  body: unknown = {},
  session: string | null = null,
): Promise<EnvironmentReply> {
  const url = new URL(`/v1/environments/${target.environmentId}/browser`, target.service);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(url, {
    protocols: ["sigo-v1", target.accountToken],
    headers: { Origin: target.webOrigin },
  } as unknown as string[]);
  const signal = AbortSignal.timeout(15_000);
  const tunnel = new TunnelSocket(socket, signal);
  try {
    await waitForTunnel(socket, signal);
    const payload = encoder.encode(JSON.stringify({ path, body: JSON.stringify(body), session }));
    const channel = await openBrowserChannel(
      target.environmentId,
      target.pin,
      await tunnel.read(signal),
      payload,
    );
    await tunnel.send(channel.encrypted, signal);
    const head = await channel.decrypt(await tunnel.read(signal));
    if (head[0] !== 1) throw new Error("Missing response head.");
    const { status, session: next } = JSON.parse(decoder.decode(head.subarray(1))) as {
      status: number;
      session?: string | null;
    };
    const chunks: Uint8Array[] = [];
    while (true) {
      const frame = await channel.decrypt(await tunnel.read(signal));
      if (frame[0] === 2) chunks.push(frame.subarray(1));
      else if (frame[0] === 3) break;
    }
    const text = decoder.decode(Buffer.concat(chunks));
    return { status, session: next, body: text ? (JSON.parse(text) as unknown) : undefined };
  } finally {
    tunnel.close();
  }
}

/**
 * 打开一条隧道流（NDJSON）：返回状态码和逐行解析的 JSON。`close` 关闭隧道；
 * 环境结束流时 `lines` 正常结束。
 */
export async function environmentStream(
  target: EnvironmentTarget,
  path: string,
  body: unknown = {},
  session: string | null = null,
): Promise<{ status: number; lines: AsyncGenerator; close(): void }> {
  const url = new URL(`/v1/environments/${target.environmentId}/browser`, target.service);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(url, {
    protocols: ["sigo-v1", target.accountToken],
    headers: { Origin: target.webOrigin },
  } as unknown as string[]);
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]);
  const tunnel = new TunnelSocket(socket, signal);
  await waitForTunnel(socket, signal);
  const payload = encoder.encode(JSON.stringify({ path, body: JSON.stringify(body), session }));
  const channel = await openBrowserChannel(
    target.environmentId,
    target.pin,
    await tunnel.read(signal),
    payload,
  );
  await tunnel.send(channel.encrypted, signal);
  const head = await channel.decrypt(await tunnel.read(signal));
  if (head[0] !== 1) throw new Error("Missing response head.");
  const { status } = JSON.parse(decoder.decode(head.subarray(1))) as { status: number };
  async function* lines() {
    let pending = "";
    try {
      while (true) {
        const frame = await channel.decrypt(await tunnel.read(signal));
        if (frame[0] === 3) break;
        if (frame[0] !== 2) continue;
        pending += decoder.decode(frame.subarray(1), { stream: true });
        for (let end = pending.indexOf("\n"); end !== -1; end = pending.indexOf("\n")) {
          yield JSON.parse(pending.slice(0, end)) as unknown;
          pending = pending.slice(end + 1);
        }
      }
    } finally {
      tunnel.close();
    }
  }
  return {
    status,
    lines: lines(),
    close() {
      controller.abort();
      tunnel.close();
    },
  };
}

/**
 * 一次隧道请求，回复包成 Web `Response`（流式响应体）：工作台 API 契约测试的中继传输用它，
 * 与桌面协议、loopback 的回复同形。`session` 是环境在加密响应头里下发的 AccessSession（含义同 `environmentRequest`）。
 * 取消响应体或 `signal` 中止都关掉隧道。
 */
export async function environmentFetch(
  target: EnvironmentTarget,
  path: string,
  body: string,
  session: string | null,
  signal: AbortSignal,
): Promise<{ response: Response; session: string | null | undefined }> {
  const url = new URL(`/v1/environments/${target.environmentId}/browser`, target.service);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(url, {
    protocols: ["sigo-v1", target.accountToken],
    headers: { Origin: target.webOrigin },
  } as unknown as string[]);
  const closed = new AbortController();
  const open = AbortSignal.any([signal, closed.signal]);
  const tunnel = new TunnelSocket(socket, open);
  try {
    await waitForTunnel(socket, open);
    const payload = encoder.encode(JSON.stringify({ path, body, session }));
    const channel = await openBrowserChannel(
      target.environmentId,
      target.pin,
      await tunnel.read(open),
      payload,
    );
    await tunnel.send(channel.encrypted, open);
    const head = await channel.decrypt(await tunnel.read(open));
    if (head[0] !== 1) throw new Error("Missing response head.");
    const parsed = JSON.parse(decoder.decode(head.subarray(1))) as {
      status: number;
      contentType?: string;
      session?: string | null;
    };
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          while (true) {
            const frame = await channel.decrypt(await tunnel.read(open));
            if (frame[0] === 3) {
              tunnel.close();
              controller.close();
              return;
            }
            if (frame[0] === 2) {
              controller.enqueue(frame.slice(1));
              return;
            }
          }
        } catch (error) {
          tunnel.close();
          controller.error(error);
        }
      },
      cancel() {
        closed.abort();
        tunnel.close();
      },
    });
    const empty = parsed.status === 204 || parsed.status === 205 || parsed.status === 304;
    if (empty) tunnel.close();
    return {
      response: new Response(empty ? null : stream, {
        status: parsed.status,
        headers: { "Content-Type": parsed.contentType ?? "application/json" },
      }),
      session: parsed.session,
    };
  } catch (error) {
    tunnel.close();
    throw error;
  }
}

/** 设备：不可导出的 P-256 签名钥，与浏览器 IndexedDB 里的设备钥同形。 */
export async function createDevice() {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  const key = { kty: "EC" as const, crv: "P-256" as const, x: jwk.x ?? "", y: jwk.y ?? "" };
  return {
    key,
    /** 用设备私钥签任意消息（P1363），给按协议自己拼证明的客户端（如扫码流程）用。 */
    async sign(message: Uint8Array) {
      return new Uint8Array(
        await crypto.subtle.sign(
          { name: "ECDSA", hash: "SHA-256" },
          keys.privateKey,
          new Uint8Array(message),
        ),
      );
    },
    /** 设备证明：签 `Sigo device proof v1\n<用途>\n<挑战>`（P1363）。 */
    async prove(purpose: string, challenge: string) {
      const signature = await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        keys.privateKey,
        encoder.encode(`Sigo device proof v1\n${purpose}\n${challenge}`),
      );
      return { challenge, key, signature: Buffer.from(signature).toString("base64url") };
    },
  };
}
export type TestDevice = Awaited<ReturnType<typeof createDevice>>;

/** 取挑战并签名，得到某个用途的设备证明。 */
export async function proveDevice(
  target: EnvironmentTarget,
  device: TestDevice,
  purpose: string,
  session: string | null = null,
) {
  const reply = await environmentRequest(target, "/api/challenge", { purpose }, session);
  const { challenge } = reply.body as { challenge: string };
  if (reply.status !== 200) throw new Error(`challenge ${reply.status}`);
  return device.prove(purpose, challenge);
}

/**
 * 设备在锁定环境公钥（pin）之后、取 grant 挑战之前生成的一次性随机数与它的承诺（按 SIGO-35 / ADR-0002 口径手写，不调用实现）：
 * commitment = base64url(SHA-256(`Sigo verification commitment v1\n<设备公钥 x>\n<设备公钥 y>\n<nonce>`))。
 * 承诺随挑战请求交给环境，随机数在 `/api/grant` 里揭示；挑战发出后换设备钥或随机数都对不上承诺。
 */
export async function commitGrant(device: TestDevice, nonce = randomToken()) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(`Sigo verification commitment v1\n${device.key.x}\n${device.key.y}\n${nonce}`),
  );
  return { nonce, commitment: Buffer.from(digest).toString("base64url") };
}
export type GrantCommitment = Awaited<ReturnType<typeof commitGrant>>;

export function randomToken() {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

/** 带承诺取 grant 挑战并签名；返回的证明连同 `nonce` 一起出示给 `/api/grant`。 */
export async function proveGrant(
  target: EnvironmentTarget,
  device: TestDevice,
  handshake?: GrantCommitment,
) {
  const { nonce, commitment } = handshake ?? (await commitGrant(device));
  const reply = await environmentRequest(target, "/api/challenge", {
    purpose: "grant",
    commitment,
  });
  if (reply.status !== 200) throw new Error(`challenge ${reply.status}`);
  const { challenge } = reply.body as { challenge: string };
  return { ...(await device.prove("grant", challenge)), nonce };
}

/**
 * 设备一侧独立算核对码（按 SIGO-35 / ADR-0002 的口径手写，不调用实现）：
 * SHA-256(`Sigo verification code v1\n<环境公钥>\n<设备公钥 x>\n<设备公钥 y>\n<grant 挑战>\n<nonce>`) 的前 40 位，
 * 每 5 位取 `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` 一个字符，4-4 分组。
 */
export async function verificationCode(
  pin: string,
  key: TestDevice["key"],
  challenge: string,
  nonce: string,
) {
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      encoder.encode(
        `Sigo verification code v1\n${pin}\n${key.x}\n${key.y}\n${challenge}\n${nonce}`,
      ),
    ),
  );
  let bits = 0n;
  for (const byte of digest.subarray(0, 5)) bits = (bits << 8n) | BigInt(byte);
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let code = "";
  for (let shift = 35n; shift >= 0n; shift -= 5n) code += alphabet[Number((bits >> shift) & 31n)];
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}
