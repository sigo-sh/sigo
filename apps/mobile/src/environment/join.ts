import { commitGrant, deviceVerificationCode } from "@herdbeat/access/client";
import {
  challengeResponseSchema,
  grantPendingSchema,
  proofMessage,
  type DeviceLabel,
  type DeviceProof,
  type ProofPurpose,
} from "@herdbeat/access/contract";
import { AccountSessionExpired, GrantRefused } from "@herdbeat/accounts/client";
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

/** 经中继接入时核对码要用的环境公钥。 */
export interface ApprovalContext {
  pin(signal: AbortSignal): Promise<string>;
}

/** 为本设备公钥申请一次性 BootstrapGrant。 */
export type GrantIssuer = (key: DeviceKey, signal: AbortSignal) => Promise<string>;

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
 * 接入环境（ADR-0002）：已受信设备凭自己的密钥连接；连接被拒时向账号服务申请 grant 并在
 * 端到端加密隧道里兑换，之后这台设备就是受信设备，下次直接连接。
 */
export async function joinEnvironment(
  post: EnvironmentPost,
  device: DeviceSigner,
  issueGrant: GrantIssuer,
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

  // 隧道已按账号给出的环境公钥锁定 pin，这时才生成随机数并交承诺，再取 grant 挑战。
  const handshake = await commitGrant(device.key, sha256);
  const proof = await proveDevice(post, device, "grant", signal, handshake.commitment);
  let grant: string;
  try {
    grant = await issueGrant(device.key, signal);
  } catch (error) {
    // 会话失效（已退出或过期）与账号里没有这台电脑一样：回「我的电脑」重新登录或核对。
    if (error instanceof GrantRefused || error instanceof AccountSessionExpired)
      throw new AccessRefused("not_in_account");
    throw error;
  }
  let redeemed: EnvironmentReply;
  try {
    redeemed = await expectOk(
      await post(
        "/api/grant",
        { ...proof, grant, nonce: handshake.nonce, ...(label && { device: label }) },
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
  if (!approval) throw new AccessRefused("grant_rejected");
  const code = await deviceVerificationCode(
    await approval.pin(signal),
    proof,
    handshake.nonce,
    sha256,
  );
  throw new ApprovalPending({ code, expiresAt: pending.expiresAt });
}
