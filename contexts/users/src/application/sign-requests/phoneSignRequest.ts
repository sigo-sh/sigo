import type { DeviceSession } from "../../domain/device-sessions/deviceSession";
import {
  decodePhoneSignPayload,
  type HlUserSignedTypedData,
} from "../../domain/sign-requests/phoneSignPayload";
import type { PhoneSignRequest } from "../../domain/sign-requests/phoneSignRequest.types";
import {
  signedExchangeBody,
  splitSignature,
  type SignedExchangeBody,
} from "../../domain/sign-requests/signedExchangeBody";
import type { SignatureRsv } from "../../domain/sign-requests/signRequest";

/**
 * 手机批准一条待签请求（ADR-0207 §2）：按契约解 payload → 金库一次确认面 + user presence 签整批 → 签名同序回传，
 * 由发起的电脑自己提交 HL。
 *
 * 撤销设备例外（Web 退出本机时自动生成 / Web「登出其他电脑」）：发起它的会话不一定还在，签名没人取——手机把已签的
 * 同名 approveAgent 一次交 server 串行中继（§6，HL 同账户只允许一个 removal 在途），被撤的电脑会话若还登着就由手机
 * 立即结束（那台电脑的会话当场失效），再结掉请求。被撤的每一台都必须是本人某台电脑的 agent（按去后缀名对上），
 * 否则整批不签。React-free。
 */

export interface PhoneSignRequestDeps {
  readonly signTypedData: (
    walletAddress: string,
    actions: readonly HlUserSignedTypedData[],
    /** 发起的电脑（server 报来的非签名上下文，金库确认面标注「电脑上报」）。 */
    initiator: PhoneSignRequest["initiator"],
  ) => Promise<readonly string[]>;
  readonly submitSignatures: (
    requestId: string,
    signatures: readonly SignatureRsv[],
  ) => Promise<void>;
  readonly listSessions: () => Promise<readonly DeviceSession[]>;
  readonly enqueueRemovals: (
    items: readonly { readonly sessionId: string; readonly request: SignedExchangeBody }[],
  ) => Promise<void>;
  /** 结束本人的一条设备会话（幂等）。 */
  readonly endSession: (sessionId: string) => Promise<void>;
  readonly now: () => number;
}

export class PhoneSignRequestRejectedError extends Error {
  readonly reason: "malformed" | "kind-mismatch" | "unknown-device";
  constructor(reason: PhoneSignRequestRejectedError["reason"]) {
    super(`phone sign request rejected: ${reason}`);
    this.name = "PhoneSignRequestRejectedError";
    this.reason = reason;
  }
}

export async function approvePhoneSignRequest(
  deps: PhoneSignRequestDeps,
  input: { readonly wallet: string; readonly request: PhoneSignRequest },
): Promise<void> {
  // bot 委托授权不签 typed data：由 bot 的签名器照 attested 原文签、自己交回 DO（`@sigla/bot` 的 approveDelegationOnPhone）
  if (input.request.kind === "botDelegation")
    throw new PhoneSignRequestRejectedError("kind-mismatch");
  const decoded = decodePhoneSignPayload(input.request.kind, input.request.payload);
  if (!decoded.ok) throw new PhoneSignRequestRejectedError(decoded.reason);
  let revoked: DeviceSession[] = [];
  if (input.request.kind === "revokeDevice") {
    const sessions = await deps.listSessions();
    const requestedAt = Date.parse(input.request.createdAt);
    for (const target of decoded.summary) {
      // 撤销按 agent 名生效（同名 approveAgent），满额替换时新登录会沿用被顶掉那台的名字：目标只认请求发出时就在、
      // agent 还没被撤掉 / 顶替的会话，迟到的旧请求撤不到新登录（SIGLA-1710）。
      const session = sessions.find(
        (candidate) =>
          candidate.client !== "mobile" &&
          target.type === "approveAgent" &&
          candidate.agentRevokedAt === null &&
          Date.parse(candidate.createdAt) <= requestedAt &&
          candidate.agentName === target.agentName &&
          candidate.agentAddress !== null &&
          candidate.agentAddress.toLowerCase() !== target.agentAddress.toLowerCase(),
      );
      if (session === undefined) throw new PhoneSignRequestRejectedError("unknown-device");
      revoked = [...revoked, session];
    }
  }
  const signatures = await deps.signTypedData(
    input.wallet,
    decoded.actions,
    input.request.initiator,
  );
  if (signatures.length !== decoded.actions.length)
    throw new Error("phoneSignRequest: signed batch mismatch");
  if (revoked.length > 0) {
    // 先踢下线（那台电脑当场失效），再交中继；中继没排上时它在设备页里仍以「待撤销」出现，可重试。
    for (const session of revoked)
      if (session.endedAt === null && Date.parse(session.expiresAt) > deps.now())
        await deps.endSession(session.sessionId);
    await deps.enqueueRemovals(
      revoked.map((session, index) => ({
        sessionId: session.sessionId,
        request: signedExchangeBody(
          decoded.actions[index] as HlUserSignedTypedData,
          signatures[index] as string,
        ),
      })),
    );
  }
  await deps.submitSignatures(input.request.requestId, signatures.map(splitSignature));
}
