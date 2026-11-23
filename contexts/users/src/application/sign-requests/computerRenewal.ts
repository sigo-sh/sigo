import {
  recoverTypedDataAddress,
  serializeSignature,
  type Hex,
  type TypedDataDefinition,
} from "viem";

import type { DeviceSessionRepository } from "../../domain/device-sessions/deviceSession";
import { decodePhoneSignPayload } from "../../domain/sign-requests/phoneSignPayload";
import type { SignRequest } from "../../domain/sign-requests/signRequest";
import { UserError } from "../../domain/userError";
import { COMPUTER_SESSION_TTL_MS } from "../../domain/userRules";

/**
 * 配对电脑的续期（ADR-0207 §5，修订节「续期」）：剩 7 天时 Web 发一条 `renew` 待签请求——换一把新的设备 agent，
 * 手机签同名 `approveAgent(<新地址>, <名> valid_until <now + 30 天>)`（缺 builder fee 时连带）。签名回来后 Web
 * 交 HL，并凭这条请求让 server 把设备会话延到同一刻、记下新 agent 地址。
 *
 * 为什么不另签 SIWE：手机金库给这把 agent 名签的 30 天授权本身就是 master 对「这台电脑再用 30 天」的证明，
 * 再签一次 SIWE 只是多一次确认。server 不判定 agent 是否被 HL 接受（ADR-0083），只核这份 master 签名：
 * 种类与发起会话对得上、名字是本会话的 agent 名、有效期就是现在起 30 天、签名者是会话钱包。
 */

/** 有效期窗口：请求最多活 2 分钟，签完到交 server 还有一次 HL 提交，故往前留 15 分钟、往后留 10 分钟时钟偏差。 */
const RENEWAL_EARLY_MS = 15 * 60 * 1000;
const RENEWAL_LATE_MS = 10 * 60 * 1000;

export interface ComputerRenewalDeps {
  readonly sessions: DeviceSessionRepository;
}

export interface ComputerRenewalActor {
  readonly userId: string;
  readonly walletAddress: string;
  readonly sessionId: string;
}

/** 恢复 typed data 的签名者（小写）；签名不是合法曲线点等任何失败 → null。 */
async function recoverSigner(
  typedData: unknown,
  signature: { readonly r: string; readonly s: string; readonly v: number },
): Promise<string | null> {
  try {
    // viem 自己从 domain 推 EIP712Domain；SDK 截出的 types 里带了就剔掉（与 `presignedUserAction` 同口径）。
    const { types, ...rest } = typedData as TypedDataDefinition;
    const { EIP712Domain: _domain, ...messageTypes } = types;
    const signer = await recoverTypedDataAddress({
      ...rest,
      types: messageTypes,
      signature: serializeSignature({
        r: signature.r as Hex,
        s: signature.s as Hex,
        v: BigInt(signature.v),
      }),
    });
    return signer.toLowerCase();
  } catch {
    return null;
  }
}

export async function renewComputerSession(
  deps: ComputerRenewalDeps,
  input: {
    readonly actor: ComputerRenewalActor;
    readonly request: SignRequest;
    readonly now: number;
  },
): Promise<{ readonly expiresAt: string; readonly agentAddress: string }> {
  const { actor, request, now } = input;
  if (
    request.kind !== "renew" ||
    request.status !== "signed" ||
    request.initiator.sessionId !== actor.sessionId ||
    !request.signatures?.[0]
  )
    throw new UserError("RENEWAL_INVALID");
  const decoded = decodePhoneSignPayload("renew", request.payload);
  const grant = decoded.ok ? decoded.summary[0] : undefined;
  const typedData = decoded.ok ? decoded.actions[0] : undefined;
  if (grant?.type !== "approveAgent" || grant.validUntil === null || !typedData)
    throw new UserError("RENEWAL_INVALID");

  const at = new Date(now).toISOString();
  const session = (await deps.sessions.list(actor.userId, "", at)).find(
    (item) => item.sessionId === actor.sessionId,
  );
  if (!session || session.endedAt !== null || session.agentName !== grant.agentName)
    throw new UserError("RENEWAL_INVALID");
  const target = now + COMPUTER_SESSION_TTL_MS;
  if (grant.validUntil < target - RENEWAL_EARLY_MS || grant.validUntil > target + RENEWAL_LATE_MS)
    throw new UserError("RENEWAL_INVALID");

  if ((await recoverSigner(typedData, request.signatures[0])) !== actor.walletAddress.toLowerCase())
    throw new UserError("RENEWAL_INVALID");

  const agentAddress = grant.agentAddress.toLowerCase();
  const expiresAt = new Date(grant.validUntil).toISOString();
  if (
    !(await deps.sessions.renewComputer(actor.userId, actor.sessionId, {
      agentAddress,
      expiresAt,
      now: at,
    }))
  )
    throw new UserError("SESSION_INVALID");
  return { expiresAt, agentAddress };
}
