import type { JsonObject } from "../sign-requests/signRequest";

/**
 * 扫码配对（ADR-0207 §3，ADR-0208 §2 §4）：一个 `pairingId` 一份状态，纯函数推进，由配对 Durable Object 串行持有。
 *
 * 创建 → 已扫 → 已签 → 已兑换；或到期 / 作废（Web 取消 `cancelled` / 手机取消 `declined`）。2 分钟、一次性：
 * - 第二台手机扫同一个码（重放）被拒；只有持扫码票据的那台能继续。
 * - 登录账户 = 扫码时手机的活跃账户；满额时顶掉哪台也在扫码时定下（server 给的默认顶替对象）。
 * - Web 只看得到状态，手机签名前后都拿不到账户 / 手机信息（钓鱼页持码人就是攻击者）。
 * - 兑换要 Web 发起时拿到的密钥；看得见二维码的人拿不到会话，也不能把配对搅黄。
 * - 授予只交出一次（并发兑换只有一个成功）。
 *
 * 这里只有状态与判定；SIWE 验签、会话签发、电脑数上限在 application 层做。
 */

export const PAIRING_TTL_MS = 120_000;

export type PairingClient = "web" | "desktop";

/** 设备信息取自 Web 发起配对那一跳的请求头，不信客户端自报。 */
export interface PairingDevice {
  readonly client: PairingClient;
  readonly label: string;
  readonly ua: string;
  readonly city: string | null;
  /** 发起端 IP 的摘要：只用于和手机比「同一网络」，不存原文。 */
  readonly ipHash: string;
}

/** Web 本地生成的设备 agent（ADR-0207 §5）；手机据此签 `approveAgent`。server 不判定它是否有效。 */
export interface PairingAgent {
  readonly address: string;
  readonly name: string;
}

/** 手机签完后交给 Web 的东西：会话归属 + 手机已签、由 Web 自己提交 HL 的 action（原样中继）。 */
export interface PairingGrant {
  readonly userId: string;
  readonly walletAddress: string;
  /** 生效的设备 agent 名：顶掉旧设备时沿用旧设备的名字，否则就是 Web 发起时给的名字。 */
  readonly agentName: string;
  readonly actions: readonly JsonObject[];
}

interface PairingBase {
  readonly pairingId: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly webSecretHash: string;
  readonly device: PairingDevice;
  readonly agent: PairingAgent;
}

/** `cancelled` = Web 取消（「不是我扫的」/ 关窗）；`declined` = 手机在确认窗取消，Web 据此自动换码并提示。 */
export type PairingVoidReason = "cancelled" | "declined";

export type PairingState =
  | (PairingBase & { readonly status: "created" })
  | (PairingBase & {
      readonly status: "scanned";
      readonly scanTicketHash: string;
      /** 扫码的手机账户：只有它能签这一单（ADR-0208 §4）。 */
      readonly phoneUserId: string;
      /** 满额时顶掉的旧电脑会话（server 在扫码时定的默认顶替对象）；不满额为 null。 */
      readonly replaceSessionId: string | null;
    })
  | (PairingBase & {
      readonly status: "signed";
      readonly scanTicketHash: string;
      readonly grant: PairingGrant;
    })
  | (PairingBase & { readonly status: "redeemed" })
  | (PairingBase & { readonly status: "expired" })
  | (PairingBase & { readonly status: "voided"; readonly reason: PairingVoidReason });

export type PairingStatus = PairingState["status"];

export type PairingEvent =
  | {
      readonly type: "scan";
      readonly scanTicketHash: string;
      readonly ipHash: string;
      readonly phoneUserId: string;
      readonly replaceSessionId: string | null;
    }
  | { readonly type: "sign"; readonly scanTicketHash: string; readonly grant: PairingGrant }
  | { readonly type: "decline"; readonly scanTicketHash: string }
  | { readonly type: "redeem"; readonly webSecretHash: string }
  | { readonly type: "cancel"; readonly webSecretHash: string }
  | { readonly type: "expire" };

export type PairingErrorCode =
  | "PAIRING_EXPIRED"
  | "PAIRING_CLOSED"
  | "PAIRING_ALREADY_SCANNED"
  | "PAIRING_OUT_OF_ORDER"
  | "PAIRING_FORBIDDEN";

/** 手机扫码后看到的确认面信息。 */
export interface PairingScanView {
  readonly device: Omit<PairingDevice, "ipHash">;
  readonly agent: PairingAgent;
  readonly sameNetwork: boolean;
  readonly expiresAt: number;
}

export type PairingResult =
  | {
      readonly ok: true;
      readonly state: PairingState;
      readonly view?: PairingScanView;
      readonly grant?: PairingGrant;
    }
  | { readonly ok: false; readonly error: PairingErrorCode; readonly state: PairingState };

const TERMINAL: ReadonlySet<PairingStatus> = new Set<PairingStatus>([
  "redeemed",
  "expired",
  "voided",
]);

export function isPairingTerminal(state: PairingState): boolean {
  return TERMINAL.has(state.status);
}

export function openPairing(input: {
  readonly pairingId: string;
  readonly webSecretHash: string;
  readonly device: PairingDevice;
  readonly agent: PairingAgent;
  readonly now: number;
}): PairingState {
  return {
    status: "created",
    pairingId: input.pairingId,
    createdAt: input.now,
    expiresAt: input.now + PAIRING_TTL_MS,
    webSecretHash: input.webSecretHash,
    device: input.device,
    agent: input.agent,
  };
}

function base(state: PairingState): PairingBase {
  const { pairingId, createdAt, expiresAt, webSecretHash, device, agent } = state;
  return { pairingId, createdAt, expiresAt, webSecretHash, device, agent };
}

function fail(state: PairingState, error: PairingErrorCode): PairingResult {
  return { ok: false, error, state };
}

export function applyPairingEvent(
  state: PairingState,
  event: PairingEvent,
  now: number,
): PairingResult {
  if (state.status === "redeemed" || state.status === "expired" || state.status === "voided")
    return fail(state, "PAIRING_CLOSED");
  if (now >= state.expiresAt) {
    const expired: PairingState = { ...base(state), status: "expired" };
    return event.type === "expire"
      ? { ok: true, state: expired }
      : fail(expired, "PAIRING_EXPIRED");
  }
  switch (event.type) {
    case "expire":
      // 闹钟可能早到（时钟偏差）；没到期就什么都不做。
      return { ok: true, state };
    case "cancel":
      if (event.webSecretHash !== state.webSecretHash) return fail(state, "PAIRING_FORBIDDEN");
      return { ok: true, state: { ...base(state), status: "voided", reason: "cancelled" } };
    case "scan": {
      if (state.status !== "created") return fail(state, "PAIRING_ALREADY_SCANNED");
      const next: PairingState = {
        ...base(state),
        status: "scanned",
        scanTicketHash: event.scanTicketHash,
        phoneUserId: event.phoneUserId,
        replaceSessionId: event.replaceSessionId,
      };
      const { ipHash: _ip, ...device } = state.device;
      return {
        ok: true,
        state: next,
        view: {
          device,
          agent: state.agent,
          sameNetwork: event.ipHash === state.device.ipHash,
          expiresAt: state.expiresAt,
        },
      };
    }
    case "sign":
      if (state.status === "created") return fail(state, "PAIRING_OUT_OF_ORDER");
      if (state.scanTicketHash !== event.scanTicketHash) return fail(state, "PAIRING_FORBIDDEN");
      if (state.status !== "scanned") return fail(state, "PAIRING_OUT_OF_ORDER");
      if (event.grant.userId !== state.phoneUserId) return fail(state, "PAIRING_FORBIDDEN");
      return {
        ok: true,
        state: {
          ...base(state),
          status: "signed",
          scanTicketHash: state.scanTicketHash,
          grant: event.grant,
        },
      };
    case "decline":
      if (state.status === "created") return fail(state, "PAIRING_OUT_OF_ORDER");
      if (state.scanTicketHash !== event.scanTicketHash) return fail(state, "PAIRING_FORBIDDEN");
      if (state.status !== "scanned") return fail(state, "PAIRING_OUT_OF_ORDER");
      return { ok: true, state: { ...base(state), status: "voided", reason: "declined" } };
    case "redeem":
      if (event.webSecretHash !== state.webSecretHash) return fail(state, "PAIRING_FORBIDDEN");
      if (state.status !== "signed") return fail(state, "PAIRING_OUT_OF_ORDER");
      return { ok: true, state: { ...base(state), status: "redeemed" }, grant: state.grant };
  }
}

/** Web 上显示的状态：只有状态与到期，不带任何账户 / 手机信息（ADR-0208 §2）。 */
export function pairingWebView(state: PairingState): {
  readonly status: PairingStatus;
  readonly expiresAt: number;
  readonly reason?: PairingVoidReason;
} {
  return {
    status: state.status,
    expiresAt: state.expiresAt,
    ...(state.status === "voided" ? { reason: state.reason } : {}),
  };
}
