import type { DeviceKey } from "@herdbeat/relay/contract";

// 手机到环境的连接：直连（终端链接里的 HTTPS origin）或经中继（账号下的电脑）。
// 上层的环境 API（证明、观察、接管）只认这个接口，不关心字节走哪条路。

/** 环境以非 2xx 回复；code 是响应体里的稳定错误码（没有时为 undefined）。 */
export class EnvironmentError extends Error {
  override name = "EnvironmentError";
  readonly status: number;
  readonly code: string | undefined;

  constructor(status: number, code?: string) {
    super(`Environment returned HTTP ${status}`);
    this.status = status;
    this.code = code;
  }
}

export interface EnvironmentReply {
  status: number;
  /** 逐块读响应体；读完或提前结束都会释放连接。 */
  chunks(): AsyncGenerator<Uint8Array, void, undefined>;
  /** 不读响应体时释放连接。 */
  discard(): Promise<void>;
}

/** 环境的 `POST /api/*`：不因状态码抛错，由调用方判断。 */
export type EnvironmentPost = (
  path: string,
  body: object,
  signal: AbortSignal,
) => Promise<EnvironmentReply>;

/** 本设备的签名钥：公钥以 JWK 出示，签名为 P-256 ECDSA（SHA-256，P1363），在硬件里完成。 */
export interface DeviceSigner {
  key: DeviceKey;
  sign(message: Uint8Array): Promise<Uint8Array>;
}

export interface EnvironmentConnection {
  /** 连接身份：直连为 origin，中继为服务与环境 id；用于设备钥和推送登记的存储键。 */
  readonly id: string;
  post: EnvironmentPost;
  /** 本设备在这台环境上的签名钥；直连未配对时为 undefined。 */
  device(): Promise<DeviceSigner | undefined>;
  /**
   * 建立 AccessSession：已受信设备凭自己的密钥连接；经中继的新设备先请账号服务代签 grant。
   * 无法接入时抛 EnvironmentError(401) 或 AccessRefused。
   */
  join(signal: AbortSignal): Promise<void>;
}

/** 读完响应体并按 JSON 解析（只给小响应用；终端流走 chunks）。 */
export async function readJson(reply: EnvironmentReply): Promise<unknown> {
  const parts: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of reply.chunks()) {
    parts.push(chunk);
    length += chunk.byteLength;
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  const text = new TextDecoder().decode(bytes);
  return text ? (JSON.parse(text) as unknown) : undefined;
}

/** 非 2xx 时读出错误码并抛 EnvironmentError；2xx 原样返回。 */
export async function expectOk(reply: EnvironmentReply): Promise<EnvironmentReply> {
  if (reply.status >= 200 && reply.status < 300) return reply;
  let code: string | undefined;
  try {
    const body = await readJson(reply);
    if (typeof body === "object" && body && "error" in body && typeof body.error === "string")
      code = body.error;
  } catch {
    // 错误体不是 JSON：只按状态码处理。
  }
  throw new EnvironmentError(reply.status, code);
}
