import {
  challengeResponseSchema,
  grantPendingSchema,
  proofMessage,
  type DeviceLabel,
  type DeviceProof,
  type ProofPurpose,
} from "../contract.ts";
import { commitGrant, deviceVerificationCode, type Sha256 } from "./grant.ts";

// 设备一侧接入环境（ADR-0002，React-free）：已受信设备凭自己的密钥 /api/connect；连接被拒时向账号服务申请
// 一次性 BootstrapGrant，在端到端加密隧道里连同 `grant` 用途的持钥证明兑换。手机和桌面主进程共用，
// 平台差异（字节走哪条路、签名钥在哪、哈希实现、账号服务）都由调用方传入。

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

/** 本设备的签名钥：公钥以 JWK 出示，签名为 P-256 ECDSA（SHA-256，P1363）。 */
export interface DeviceSigner {
  key: DeviceProof["key"];
  sign(message: Uint8Array): Promise<Uint8Array>;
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

export type AccessRefusal =
  /** 账号里没有这台电脑，或账号服务不肯为它代签。 */
  | "not_in_account"
  /** 环境拒绝了 grant（过期、已用、不属于这台电脑或这台设备）。 */
  | "grant_rejected"
  /** 这台设备在电脑上被撤销过，账号代签不能恢复。 */
  | "device_revoked";

export class AccessRefused extends Error {
  override name = "AccessRefused";
  readonly reason: AccessRefusal;
  constructor(reason: AccessRefusal) {
    super(`Environment access refused: ${reason}.`);
    this.reason = reason;
  }
}

/** 等待批准：本设备自己算出的核对码与请求到期时间（毫秒）。 */
export interface WaitingApproval {
  code: string;
  expiresAt: number;
}

/**
 * 电脑开了「新设备需批准」：grant 已兑换成 PendingApproval，连接里留着批准后可用的 token。
 * 调用方显示核对码并轮询 `/api/approval`，不要再次 join（会换掉这次请求和码）。
 */
export class ApprovalPending extends Error {
  override name = "ApprovalPending";
  readonly waiting: WaitingApproval;
  constructor(waiting: WaitingApproval) {
    super("Environment requires approval.");
    this.waiting = waiting;
  }
}

/** 为本设备公钥申请一次性 BootstrapGrant。 */
export type GrantIssuer = (key: DeviceProof["key"], signal: AbortSignal) => Promise<string>;

/** 账号服务拒绝代签或账号会话已失效：两种都按「账号里没有这台电脑」处理。 */
export type GrantRefusalCheck = (error: unknown) => boolean;

export interface JoinOptions {
  sha256: Sha256;
  issueGrant: GrantIssuer;
  /** 申请 grant 失败时，这个错误是否表示账号不肯代签（含会话失效）。 */
  refusesGrant: GrantRefusalCheck;
  /** 兑换 grant 时自报的名称与类型，只用于电脑上的设备列表辨认。 */
  label?: DeviceLabel | undefined;
  /** 经中继接入时核对码要用的环境公钥；没有时需要批准的兑换按 grant 被拒处理。 */
  pin?: ((signal: AbortSignal) => Promise<string>) | undefined;
}

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** 取一个用途的挑战并签名，得到持钥证明。`grant` 用途必须带设备承诺（见 `commitGrant`）。 */
export async function proveDevice(
  post: EnvironmentPost,
  device: DeviceSigner,
  purpose: ProofPurpose,
  signal: AbortSignal,
  commitment?: string,
): Promise<DeviceProof> {
  const reply = await expectOk(
    await post("/api/challenge", { purpose, ...(commitment && { commitment }) }, signal),
  );
  const { challenge } = challengeResponseSchema.parse(await readJson(reply));
  const signature = await device.sign(new TextEncoder().encode(proofMessage(purpose, challenge)));
  return { challenge, key: device.key, signature: base64url(signature) };
}

/**
 * 接入环境：已受信设备凭自己的密钥连接；连接被拒时向账号服务申请 grant 并在端到端加密隧道里兑换，
 * 之后这台设备就是受信设备，下次直接连接。需要批准时抛 ApprovalPending，被拒时抛 AccessRefused。
 */
export async function joinEnvironment(
  post: EnvironmentPost,
  device: DeviceSigner,
  signal: AbortSignal,
  options: JoinOptions,
): Promise<void> {
  const connection = await proveDevice(post, device, "connect", signal);
  const connected = await post("/api/connect", connection, signal);
  if (connected.status !== 401) {
    await (await expectOk(connected)).discard();
    return;
  }
  await connected.discard();

  // 隧道已按账号给出的环境公钥锁定 pin，这时才生成随机数并交承诺，再取 grant 挑战。
  const handshake = await commitGrant(device.key, options.sha256);
  const proof = await proveDevice(post, device, "grant", signal, handshake.commitment);
  let grant: string;
  try {
    grant = await options.issueGrant(device.key, signal);
  } catch (error) {
    // 会话失效（已退出或过期）与账号里没有这台电脑一样：回「我的电脑」重新登录或核对。
    if (options.refusesGrant(error)) throw new AccessRefused("not_in_account");
    throw error;
  }
  let redeemed: EnvironmentReply;
  try {
    redeemed = await expectOk(
      await post(
        "/api/grant",
        {
          ...proof,
          grant,
          nonce: handshake.nonce,
          ...(options.label && { device: options.label }),
        },
        signal,
      ),
    );
  } catch (error) {
    if (error instanceof EnvironmentError && error.status === 403)
      throw new AccessRefused(
        error.code === "device_revoked" ? "device_revoked" : "grant_rejected",
      );
    throw error;
  }
  if (redeemed.status !== 202) {
    await redeemed.discard();
    return;
  }
  const { pending } = grantPendingSchema.parse(await readJson(redeemed));
  // 没有 pin 就算不出可信的码：不显示环境给的码，按 grant 被拒处理。
  if (!options.pin) throw new AccessRefused("grant_rejected");
  const code = await deviceVerificationCode(
    await options.pin(signal),
    proof,
    handshake.nonce,
    options.sha256,
  );
  throw new ApprovalPending({ code, expiresAt: pending.expiresAt });
}
