/**
 * 手机待签请求（Phone Sign Request，ADR-0207 §2）：Web / 桌面的全部 master 动作都走它。
 *
 * Web 构造 user-signed action → 每用户一个 inbox Durable Object 分发 → 手机原生确认面所见即所签 →
 * 签名回传 → Web 自己提交 HL。server 只中转，不解析 payload，也不判定 action 是否会被 HL 接受（ADR-0083）。
 *
 * 不变量：一次性、2 分钟过期、绑定发起它的设备会话；同一地址多台手机时先签者胜。
 */

export const SIGN_REQUEST_TTL_MS = 120_000;
/** 每个发起会话同时挂着的待签上限：挡住刷请求骚扰手机。 */
export const MAX_PENDING_SIGN_REQUESTS_PER_SESSION = 5;

/**
 * 确认面与推送文案按种类分；payload 仍是 Web 构造的原始 action。
 * 例外 `botDelegation`（SIGLA-1830）：payload 是 bot 所有者 DO 签发的 attested 授权原文（`{ authorization }`），手机照它签
 * `approveAgent` 后自己交回 DO，再以那条签名结掉请求（回执，电脑不拿它提交）。
 * 没有 `vaultTransfer`：它是 L1 action（phantom agent 签名），HL 允许 agent 发，由电脑自己的设备 agent 签；
 * master 金库不签静默档（ADR-0207 修订，SIGLA-1703）。
 * `revokeAgent`（SIGLA-1394）：Web 的 API Wallets 列表撤销任意一把 named agent（同名 approveAgent 指向零地址），一次一把；
 * 与 `revokeDevice` 不同，它不牵涉设备会话，签名照常交回发起的电脑自己提交 HL。
 */
export const SIGN_REQUEST_KINDS = [
  "enableTrading",
  "withdraw",
  "transfer",
  "renew",
  "revokeDevice",
  "revokeAgent",
  "botDelegation",
] as const;
export type SignRequestKind = (typeof SIGN_REQUEST_KINDS)[number];

export type SessionClient = "mobile" | "web" | "desktop";

/** server 原样中继、不解析的 JSON（Web 构造的 action / 手机已签的 action）。 */
export type JsonValue =
  string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };

export interface SignRequestActor {
  readonly sessionId: string;
  readonly client: SessionClient;
}

/** HL user-signed action 的 EIP-712 签名（`{ r, s, v }`）。 */
export interface SignatureRsv {
  readonly r: string;
  readonly s: string;
  readonly v: number;
}

export type SignRequestStatus = "pending" | "signed" | "rejected" | "expired" | "voided";

export interface SignRequest {
  readonly requestId: string;
  readonly userId: string;
  readonly kind: SignRequestKind;
  readonly payload: JsonObject;
  readonly initiator: {
    readonly sessionId: string;
    readonly client: Exclude<SessionClient, "mobile">;
    readonly deviceLabel: string | null;
    /**
     * 电脑发起时 Cloudflare 报的「城市, 国家」（≤120 字，同配对口径）；非签名上下文，原生确认面标注
     * 「Reported by the computer」（ADR-0250 §5）。上线前已存的请求没有这两项，按缺省处理。
     */
    readonly city?: string | null;
    /** 电脑出口 IP 的哈希（`pairing-ip:` 前缀，同配对桶）：只用来算手机侧 `sameNetwork`，永不出线。 */
    readonly ipHash?: string | null;
  };
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly status: SignRequestStatus;
  /** 与 `payload.actions` 同序，一条 action 一个签名（开启交易 = agent + builder fee 两签、一次 user presence）。 */
  readonly signatures?: readonly SignatureRsv[];
  /** 签 / 拒的那台手机的会话；先签者胜由它记账。 */
  readonly resolvedBy?: string;
  readonly resolvedAt?: number;
}

export type SignRequestEvent =
  | {
      readonly type: "sign";
      readonly by: SignRequestActor;
      readonly signatures: readonly SignatureRsv[];
    }
  | { readonly type: "reject"; readonly by: SignRequestActor }
  | { readonly type: "read"; readonly by: SignRequestActor }
  | { readonly type: "sessionEnded"; readonly sessionId: string }
  | { readonly type: "expire" };

export type SignRequestErrorCode =
  | "SIGN_REQUEST_EXPIRED"
  | "SIGN_REQUEST_CLOSED"
  | "SIGN_REQUEST_FORBIDDEN"
  | "SIGN_REQUEST_MISMATCH";

export type SignRequestResult =
  | { readonly ok: true; readonly request: SignRequest }
  | { readonly ok: false; readonly error: SignRequestErrorCode; readonly request: SignRequest };

export function openSignRequest(input: {
  readonly requestId: string;
  readonly userId: string;
  readonly kind: SignRequestKind;
  readonly payload: JsonObject;
  readonly initiator: SignRequest["initiator"];
  readonly now: number;
}): SignRequest {
  return {
    requestId: input.requestId,
    userId: input.userId,
    kind: input.kind,
    payload: input.payload,
    initiator: input.initiator,
    createdAt: input.now,
    expiresAt: input.now + SIGN_REQUEST_TTL_MS,
    status: "pending",
  };
}

/** 过了期限的待签视为已过期（闹钟没跑到也一样）。 */
function settle(request: SignRequest, now: number): SignRequest {
  return request.status === "pending" && now >= request.expiresAt
    ? { ...request, status: "expired" }
    : request;
}

export function applySignRequestEvent(
  current: SignRequest,
  event: SignRequestEvent,
  now: number,
): SignRequestResult {
  const request = settle(current, now);
  switch (event.type) {
    case "expire":
      return { ok: true, request };
    case "read":
      if (event.by.sessionId !== request.initiator.sessionId)
        return { ok: false, error: "SIGN_REQUEST_FORBIDDEN", request };
      return { ok: true, request };
    case "sessionEnded":
      // 撤销设备的请求是退出时生成的：发起会话结束后它仍要送到手机上。
      if (
        request.status !== "pending" ||
        request.kind === "revokeDevice" ||
        event.sessionId !== request.initiator.sessionId
      )
        return { ok: true, request };
      return { ok: true, request: { ...request, status: "voided", resolvedAt: now } };
    case "sign":
    case "reject": {
      if (event.by.client !== "mobile")
        return { ok: false, error: "SIGN_REQUEST_FORBIDDEN", request };
      if (request.status === "expired")
        return { ok: false, error: "SIGN_REQUEST_EXPIRED", request };
      if (request.status !== "pending") return { ok: false, error: "SIGN_REQUEST_CLOSED", request };
      if (event.type === "sign" && event.signatures.length !== expectedSignatureCount(request))
        return { ok: false, error: "SIGN_REQUEST_MISMATCH", request };
      return {
        ok: true,
        request:
          event.type === "sign"
            ? {
                ...request,
                status: "signed",
                signatures: event.signatures,
                resolvedBy: event.by.sessionId,
                resolvedAt: now,
              }
            : { ...request, status: "rejected", resolvedBy: event.by.sessionId, resolvedAt: now },
      };
    }
  }
}

/** 手机该回几条签名：bot 委托授权恒一条（`approveAgent` 回执），其余 = payload 契约 `{ actions: [...] }` 的条数。 */
export function expectedSignatureCount(request: Pick<SignRequest, "kind" | "payload">): number {
  return request.kind === "botDelegation" ? 1 : payloadActionCount(request.payload);
}

/** payload 契约 `{ actions: [...] }` 的条数（Web 构造、手机按同序回签名）。 */
export function payloadActionCount(payload: JsonObject): number {
  const actions = payload["actions"];
  return Array.isArray(actions) ? actions.length : 0;
}

/**
 * 观察者（读请求的那台手机）与发起电脑是否同一出口网络：观察者相对量，不落库、逐连接算。
 * 任一侧没有出口哈希（本地无 IP 头 / 上线前的旧请求）⇒ `null`，原生按「未知 + 异网警示」降级。
 */
export function initiatorSameNetwork(
  request: Pick<SignRequest, "initiator">,
  observerIpHash: string | null,
): boolean | null {
  const initiatorIpHash = request.initiator.ipHash ?? null;
  if (initiatorIpHash === null || observerIpHash === null) return null;
  return initiatorIpHash === observerIpHash;
}

export function isSignRequestPending(request: SignRequest, now: number): boolean {
  return settle(request, now).status === "pending";
}

export function canOpenSignRequest(
  requests: readonly SignRequest[],
  sessionId: string,
  now: number,
): boolean {
  return (
    requests.filter(
      (request) => request.initiator.sessionId === sessionId && isSignRequestPending(request, now),
    ).length < MAX_PENDING_SIGN_REQUESTS_PER_SESSION
  );
}
