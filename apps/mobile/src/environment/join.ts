import {
  challengeResponseSchema,
  formatVerificationCode,
  grantPendingSchema,
  proofMessage,
  verificationCodeMessage,
  type DeviceLabel,
  type DeviceProof,
  type ProofPurpose,
} from "@herdbeat/access/contract";
import type { DeviceKey } from "@herdbeat/relay/contract";
import { sha256 } from "@noble/hashes/sha2.js";

import {
  EnvironmentError,
  expectOk,
  readJson,
  type DeviceSigner,
  type EnvironmentPost,
  type EnvironmentReply,
} from "./connection.ts";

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

/**
 * 设备一侧的核对码（HERD-44 口径）：账号给出的环境公钥（隧道 pin）、本设备公钥和它签过的 grant 挑战。
 * 绝不采用环境回的码：中间人换了 pin，两侧的码就对不上。
 */
export function verificationCode(pin: string, proof: DeviceProof): string {
  const message = verificationCodeMessage(pin, proof.key, proof.challenge);
  return formatVerificationCode(sha256(new TextEncoder().encode(message)));
}

/** 经中继接入时核对码要用的环境公钥。 */
export interface ApprovalContext {
  pin(signal: AbortSignal): Promise<string>;
}

/** 账号服务拒绝代签（未登录、电脑不属于本账号或已解除）。 */
export class GrantRefused extends Error {
  override name = "GrantRefused";
}

/** 为本设备公钥申请一次性 BootstrapGrant。 */
export type GrantIssuer = (key: DeviceKey, signal: AbortSignal) => Promise<string>;

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** 取一个用途的挑战并签名，得到持钥证明。 */
export async function proveDevice(
  post: EnvironmentPost,
  device: DeviceSigner,
  purpose: ProofPurpose,
  signal: AbortSignal,
): Promise<DeviceProof> {
  const reply = await expectOk(await post("/api/challenge", { purpose }, signal));
  const { challenge } = challengeResponseSchema.parse(await readJson(reply));
  const signature = device.sign(new TextEncoder().encode(proofMessage(purpose, challenge)));
  return { challenge, key: device.key, signature: base64url(signature) };
}

/**
 * 接入环境（ADR-0002）：已受信设备凭自己的密钥连接；连接被拒且有代签途径时，申请 grant 并在
 * 端到端加密隧道里兑换，之后这台设备就是受信设备，下次直接连接。
 */
export async function joinEnvironment(
  post: EnvironmentPost,
  device: DeviceSigner,
  issueGrant: GrantIssuer | undefined,
  signal: AbortSignal,
  /** 兑换 grant 时自报的名称与类型，只用于电脑上的设备列表辨认。 */
  label?: DeviceLabel,
  approval?: ApprovalContext,
): Promise<void> {
  const connection = await proveDevice(post, device, "connect", signal);
  const connected = await post("/api/connect", connection, signal);
  if (connected.status !== 401) {
    await (await expectOk(connected)).discard();
    return;
  }
  await connected.discard();
  if (!issueGrant) throw new EnvironmentError(401);

  const proof = await proveDevice(post, device, "grant", signal);
  let grant: string;
  try {
    grant = await issueGrant(device.key, signal);
  } catch (error) {
    if (error instanceof GrantRefused) throw new AccessRefused("not_in_account");
    throw error;
  }
  let redeemed: EnvironmentReply;
  try {
    redeemed = await expectOk(
      await post("/api/grant", { ...proof, grant, ...(label && { device: label }) }, signal),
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
  if (!approval) throw new AccessRefused("grant_rejected");
  const code = verificationCode(await approval.pin(signal), proof);
  throw new ApprovalPending({ code, expiresAt: pending.expiresAt });
}
