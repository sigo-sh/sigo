import { commitGrant, deviceVerificationCode } from "@sigo/access/client";
import { approvalStatusSchema, grantPendingSchema } from "@sigo/access/contract";
import { HTTPError } from "ky";
import { z } from "zod";

import { devicePublicKey } from "./device-key.ts";
import { browserDeviceLabel } from "./device-label.ts";
import { proveDevice, type EnvironmentClient } from "./environment-api.ts";
import {
  AccountSessionExpired,
  GrantRefused,
  requestBootstrapGrant,
} from "./features/account/account-api.ts";
import { EnvironmentNotInAccountError, type RemoteEnvironment } from "./remote-connection.ts";

// 远程环境的接入（ADR-0002 代签流程）：已受信的设备凭自己的密钥直接换 AccessSession；
// 新设备先请中继为本设备公钥代签一次性 BootstrapGrant，再在端到端加密隧道里连同持钥证明交给环境兑换。
// 环境开了「新设备需批准」时兑换只得到 PendingApproval：本设备自己算核对码，等环境本机或受信设备批准。

export type RemoteRefusal =
  /** 账号里没有这台电脑，或中继不肯为它代签。 */
  | "not_in_account"
  /** 环境拒绝了 grant（过期、已用、不属于这台电脑或这台设备）。 */
  | "grant_rejected"
  /** 这台设备在电脑上被撤销过，账号代签不能恢复。 */
  | "device_revoked"
  /** 「新设备需批准」时电脑上拒绝了这台设备的请求。 */
  | "approval_denied";

export class RemoteAccessRefused extends Error {
  override name = "RemoteAccessRefused";
  readonly reason: RemoteRefusal;
  constructor(reason: RemoteRefusal) {
    super(`Remote access refused: ${reason}.`);
    this.reason = reason;
  }
}

async function errorCode(error: HTTPError) {
  const body: unknown = await error.response.json().catch(() => undefined);
  return typeof body === "object" && body && "error" in body ? body.error : undefined;
}

/** 等待批准中：本设备算出的核对码与请求到期时间（毫秒）。 */
export const waitingApprovalSchema: z.ZodObject<{ code: z.ZodString; expiresAt: z.ZodNumber }> =
  z.object({ code: z.string(), expiresAt: z.number().int() });
export type WaitingApproval = z.infer<typeof waitingApprovalSchema>;

function approvalKey({ service, environmentId }: RemoteEnvironment) {
  return `sigo-relay-approval:${service.origin}:${environmentId}`;
}

/** 本标签页里正在等待的批准（刷新后仍能显示同一个码与「已拒绝」）。 */
export function loadWaitingApproval(remote: RemoteEnvironment): WaitingApproval | undefined {
  try {
    const parsed = waitingApprovalSchema.safeParse(
      JSON.parse(sessionStorage.getItem(approvalKey(remote)) ?? "null"),
    );
    return parsed.success ? parsed.data : undefined;
  } catch {
    // 存储不可用或内容损坏时当作没有等待中的请求，重新请求即可。
    return undefined;
  }
}

export function clearWaitingApproval(remote: RemoteEnvironment): void {
  try {
    sessionStorage.removeItem(approvalKey(remote));
  } catch {
    // 存储不可用时本来就没有记录。
  }
}

function saveWaitingApproval(remote: RemoteEnvironment, waiting: WaitingApproval) {
  try {
    sessionStorage.setItem(approvalKey(remote), JSON.stringify(waiting));
  } catch {
    // 存储不可用时只在本次页面里显示核对码。
  }
}

async function sha256(bytes: Uint8Array) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)));
}

/** 等待批准的设备凭 `/api/grant` 下发的 token 查询状态。 */
export async function readApprovalStatus(client: EnvironmentClient, signal?: AbortSignal) {
  const reply = await client.api.post("/api/approval", { ...(signal && { signal }) }).json();
  return approvalStatusSchema.parse(reply);
}

/** 接入远程环境；需要批准时返回本设备的核对码，否则接入完成返回 undefined。 */
export async function joinRemoteEnvironment(
  client: EnvironmentClient,
  key: CryptoKeyPair,
  signal?: AbortSignal,
): Promise<WaitingApproval | undefined> {
  const { target: remote, connection } = client;
  if (remote.shell !== "browser" || !connection)
    throw new Error("Missing remote environment connection.");
  try {
    await client.api.post("/api/connect", {
      json: await proveDevice(client, "connect", key, signal),
      ...(signal && { signal }),
    });
    clearWaitingApproval(remote);
    return undefined;
  } catch (error) {
    if (!(error instanceof HTTPError) || error.response.status !== 401) throw error;
  }
  // 隧道已按账号给出的环境公钥锁定 pin，这时才生成随机数并交承诺，再取 grant 挑战。
  const pin = await connection.pin();
  const handshake = await commitGrant(await devicePublicKey(key), sha256);
  const proof = await proveDevice(client, "grant", key, signal, handshake.commitment);
  let grant: string;
  try {
    grant = await requestBootstrapGrant(remote.service, remote.environmentId, proof.key, signal);
  } catch (error) {
    // 会话失效（已退出或过期）与账号里没有这台电脑一样：回「我的电脑」重新登录或核对。
    if (error instanceof GrantRefused || error instanceof AccountSessionExpired)
      throw new RemoteAccessRefused("not_in_account");
    throw error;
  }
  try {
    const response = await client.api.post("/api/grant", {
      json: { ...proof, grant, nonce: handshake.nonce, device: browserDeviceLabel() },
      ...(signal && { signal }),
    });
    if (response.status !== 202) return undefined;
    const { pending } = grantPendingSchema.parse(await response.json());
    const code = await deviceVerificationCode(pin, proof, handshake.nonce, sha256);
    const waiting = { code, expiresAt: pending.expiresAt };
    saveWaitingApproval(remote, waiting);
    return waiting;
  } catch (error) {
    if (error instanceof HTTPError && error.response.status === 403)
      throw new RemoteAccessRefused(
        (await errorCode(error)) === "device_revoked" ? "device_revoked" : "grant_rejected",
      );
    throw error;
  }
}

/** 远程接入失败的原因；不是接入被拒时返回 undefined。 */
export function remoteRefusal(error: unknown): RemoteRefusal | undefined {
  if (error instanceof RemoteAccessRefused) return error.reason;
  if (error instanceof EnvironmentNotInAccountError) return "not_in_account";
  return undefined;
}
