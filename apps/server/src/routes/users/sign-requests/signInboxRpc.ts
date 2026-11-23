import {
  initiatorSameNetwork,
  type SignatureRsv,
  type SignRequest,
  type SignRequestActor,
  type SignRequestErrorCode,
} from "@sigla/users/server";

import type { AgentRemoval } from "./agentRemovalRelay";
import type { PhoneSignInbox } from "./PhoneSignInbox";

/** 发起端会话被内部转发时带上的身份头（只有本 Worker 能打到 DO）。 */
export const INBOX_SESSION_HEADER = "X-Sigla-Session-Id";
export const INBOX_CLIENT_HEADER = "X-Sigla-Client";
/** 手机实时通道接入时的出口网络哈希（路由算好转给 DO，存进 socket attachment，逐连接算 `sameNetwork`）。 */
export const INBOX_IP_HASH_HEADER = "X-Sigla-Ip-Hash";

export type SignRequestOutcome =
  | { readonly ok: true; readonly request: SignRequest }
  | {
      readonly ok: false;
      readonly error: SignRequestErrorCode | "SIGN_REQUEST_NOT_FOUND" | "SIGN_REQUEST_LIMIT";
    };

/** 路由侧看到的 RPC 面（同 `PairingSessionRpc`：避开 stub 在递归 JSON 类型上的 TS2589）。 */
export interface PhoneSignInboxRpc {
  create(request: SignRequest, now: number): Promise<SignRequestOutcome>;
  pending(now: number): Promise<readonly SignRequest[]>;
  read(requestId: string, by: SignRequestActor, now: number): Promise<SignRequestOutcome>;
  reject(requestId: string, by: SignRequestActor, now: number): Promise<SignRequestOutcome>;
  sign(
    requestId: string,
    by: SignRequestActor,
    signatures: readonly SignatureRsv[],
    now: number,
  ): Promise<SignRequestOutcome>;
  sessionEnded(sessionId: string, now: number): Promise<void>;
  enqueueRemovals(items: readonly AgentRemoval[]): Promise<readonly AgentRemoval[]>;
  removals(): Promise<readonly AgentRemoval[]>;
  fetch(request: Request): Response | Promise<Response>;
}

export function phoneSignInbox(
  namespace: DurableObjectNamespace<PhoneSignInbox>,
  userId: string,
): PhoneSignInboxRpc {
  // 先落到 unknown 再收窄：结构比较本身就会触发 TS2589。
  const stub: unknown = namespace.getByName(userId);
  return stub as PhoneSignInboxRpc;
}

/**
 * 手机看到的待签：payload 原样（所见即所签由原生确认面解析），发起端露设备类型、名字、城市与是否同网
 * （ADR-0250 §5 的非签名上下文）。`sameNetwork` 以读它的那台手机的出口为准，故按观察者逐个算；
 * 出口哈希本身不出线。
 */
export function phoneView(request: SignRequest, observerIpHash: string | null) {
  return {
    requestId: request.requestId,
    kind: request.kind,
    payload: request.payload,
    initiator: {
      client: request.initiator.client,
      deviceLabel: request.initiator.deviceLabel,
      city: request.initiator.city ?? null,
      sameNetwork: initiatorSameNetwork(request, observerIpHash),
    },
    createdAt: new Date(request.createdAt).toISOString(),
    expiresAt: new Date(request.expiresAt).toISOString(),
    status: request.status,
  };
}

/** 发起端看到的结局：签名（与 `payload.actions` 同序）只回给发起会话。 */
export function initiatorView(request: SignRequest) {
  return {
    requestId: request.requestId,
    kind: request.kind,
    status: request.status,
    expiresAt: new Date(request.expiresAt).toISOString(),
    ...(request.signatures ? { signatures: request.signatures } : {}),
  };
}
