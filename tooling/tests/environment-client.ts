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
    protocols: ["herdbeat-v1", target.accountToken],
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
    /** 设备证明：签 `Herdbeat device proof v1\n<用途>\n<挑战>`（P1363）。 */
    async prove(purpose: string, challenge: string) {
      const signature = await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        keys.privateKey,
        encoder.encode(`Herdbeat device proof v1\n${purpose}\n${challenge}`),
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
