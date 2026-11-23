import { serializeSignature, UserRejectedRequestError, type Hex } from "viem";

import type { InitiatedSignRequest } from "../../domain/pairing/computerPairing.types";
import {
  decodePhoneSignPayload,
  type PhoneSignActionSummary,
} from "../../domain/sign-requests/phoneSignPayload";
import {
  phoneSignRequestKindFor,
  type PhoneSignKindTypedData,
} from "../../domain/sign-requests/phoneSignRequestKind";
import type {
  SessionClient,
  SignRequestKind,
  SignRequestStatus,
} from "../../domain/sign-requests/signRequest";
import type { ComputerApi } from "../../infrastructure/http/computerApi";

/**
 * 电脑侧的手机待签请求（ADR-0207 §1 §2）：把要签的 HL user-signed typed data 包成一条请求送到手机，等手机签完把
 * 签名同序交回。配对手机 master 签名器（`createPhoneMasterWallet`）的 `requestSignatures` 就是它。
 *
 * - 结局等待：inbox 实时通道推状态帧为主，3 秒一次轮询兜底（通道断了也不会挂死），过期后再读一次定局。
 * - 手机拒绝 / 本机取消 ⇒ viem `UserRejectedRequestError`（4001，调用方的拒签分类照旧成立）；
 *   过期 / 发起会话已结束 ⇒ `PhoneSignRequestExpiredError`；手机端不支持的 action ⇒ `PhoneSignUnsupportedError`。
 * - 请求作为快照发布（kind / 到期时间 / 明细 / 状态），壳据此渲染「在手机上确认」弹窗；结局（已批准 / 被拒 / 已过期）
 *   的终态快照留着，让弹窗把结果讲完，由 `cancel()`（关弹窗）或下一条请求清掉；本机主动取消直接清空。React-free。
 */

export class PhoneSignRequestExpiredError extends Error {
  readonly kind = "phoneSignRequestExpired" as const;
  constructor() {
    super("The request on your phone expired");
    this.name = "PhoneSignRequestExpiredError";
  }
}

export class PhoneSignUnsupportedError extends Error {
  readonly kind = "phoneSignUnsupported" as const;
  constructor() {
    super("This action can't be approved on the paired phone");
    this.name = "PhoneSignUnsupportedError";
  }
}

export type PhoneSignStatus = "waiting" | "approved" | "rejected" | "expired";

/** 被登出的那台电脑（撤销设备请求的明细只有 agent 名，名字由发起方带上）。 */
export interface PhoneSignComputer {
  readonly agentName: string;
  readonly label: string | null;
  readonly client: SessionClient;
}

export interface PhoneSignPending {
  readonly requestId: string;
  readonly kind: SignRequestKind;
  readonly expiresAt: number;
  readonly status: PhoneSignStatus;
  /** 解码后的 action 明细（给确认弹窗列「手机上会看到什么」；解不出 ⇒ 空）。 */
  readonly summary: readonly PhoneSignActionSummary[];
  readonly computers: readonly PhoneSignComputer[];
}

export interface SignRequestStatusFrame {
  readonly requestId: string;
  readonly status: SignRequestStatus;
}

export interface PhoneSignRequesterDeps {
  readonly api: Pick<ComputerApi, "createSignRequest" | "readSignRequest">;
  /**
   * 带当前设备会话的 access token 调一次 users API（ADR-0249：token 只在会话 controller 内存，每次现取）。
   * 没有会话 ⇒ 抛 `PhoneSignRequestExpiredError`；access 被拒先刷新再重试一次由壳负责。
   */
  readonly withAccess: <T>(run: (token: string) => Promise<T>) => Promise<T>;
  /** 本会话的设备 agent 地址：区分「开启交易」与「续期」。 */
  readonly deviceAgentAddress: () => string | null;
  /** 订阅本会话 inbox 状态帧（凭据由壳现取）；返回退订函数。 */
  readonly watch: (onFrame: (frame: SignRequestStatusFrame) => void) => () => void;
  readonly now: () => number;
  readonly setTimer: (callback: () => void, delayMs: number) => () => void;
}

export interface PhoneSignRequester {
  /** 送一批 typed data 到手机签；`kind` 缺省按内容推（撤销设备由退出流程显式给）。 */
  readonly request: (
    actions: readonly PhoneSignKindTypedData[],
    kind?: SignRequestKind,
    computers?: readonly PhoneSignComputer[],
  ) => Promise<{ readonly requestId: string; readonly signatures: readonly Hex[] }>;
  /**
   * 送一份 bot 委托授权到手机（SIGLA-1830）：手机照 attested 原文签、自己交回 bot DO，这里只等结局——批准即返回
   *（签名是回执，电脑不拿它提交），拒绝 / 过期同 `request`。
   */
  readonly requestBotDelegation: (authorization: unknown) => Promise<void>;
  /** 只送达、不等结局（退出时的撤销设备：会话随即结束，由手机签完交 server 中继）。 */
  readonly deliver: (
    actions: readonly PhoneSignKindTypedData[],
    kind: SignRequestKind,
  ) => Promise<void>;
  /** 等待中 ⇒ 本机放弃等待；已出结局 ⇒ 收起终态快照（关掉弹窗）。 */
  readonly cancel: () => void;
  readonly getSnapshot: () => PhoneSignPending | null;
  readonly subscribe: (listener: () => void) => () => void;
}

const POLL_MS = 3_000;
/** 过期后多等一会儿再定局：手机可能在最后一刻签完。 */
const SETTLE_GRACE_MS = 5_000;

function toHex(signature: { readonly r: string; readonly s: string; readonly v: number }): Hex {
  return serializeSignature({
    r: signature.r as Hex,
    s: signature.s as Hex,
    v: BigInt(signature.v),
  });
}

export function createPhoneSignRequester(deps: PhoneSignRequesterDeps): PhoneSignRequester {
  let pending: PhoneSignPending | null = null;
  let abandon: (() => void) | null = null;
  const listeners = new Set<() => void>();

  function publish(next: PhoneSignPending | null): void {
    pending = next;
    for (const listener of listeners) listener();
  }

  function kindOf(actions: readonly PhoneSignKindTypedData[], kind?: SignRequestKind) {
    const resolved = kind ?? phoneSignRequestKindFor(actions, deps.deviceAgentAddress());
    if (resolved === null) throw new PhoneSignUnsupportedError();
    return resolved;
  }

  function waitForOutcome(created: InitiatedSignRequest): Promise<readonly Hex[]> {
    return new Promise((resolve, reject) => {
      let done = false;
      let reading = false;
      const stops: (() => void)[] = [];
      const finish = (terminal: PhoneSignStatus | null, outcome: () => void) => {
        if (done) return;
        done = true;
        for (const stop of stops) stop();
        if (pending?.requestId === created.requestId)
          publish(terminal === null ? null : { ...pending, status: terminal });
        abandon = null;
        outcome();
      };
      const settle = (request: InitiatedSignRequest) => {
        if (request.status === "pending") return;
        if (request.status === "signed" && request.signatures)
          finish("approved", () => resolve((request.signatures ?? []).map(toHex)));
        else if (request.status === "rejected")
          finish("rejected", () =>
            reject(new UserRejectedRequestError(new Error("Rejected on phone"))),
          );
        else finish("expired", () => reject(new PhoneSignRequestExpiredError()));
      };
      const read = async (final: boolean) => {
        if (done || reading) return;
        reading = true;
        try {
          // 每次现取 access：等手机签名可能跨过 access 轮换，旧 token 会被拒。
          const request = await deps.withAccess((token) =>
            deps.api.readSignRequest(token, created.requestId),
          );
          if (final && request.status === "pending")
            finish("expired", () => reject(new PhoneSignRequestExpiredError()));
          else settle(request);
        } catch (error) {
          if (final)
            finish(null, () => reject(error instanceof Error ? error : new Error(String(error))));
        } finally {
          reading = false;
        }
      };
      const poll = () => {
        stops.push(
          deps.setTimer(() => {
            void read(false).then(() => {
              if (!done) poll();
            });
          }, POLL_MS),
        );
      };
      stops.push(
        deps.watch((frame) => {
          if (frame.requestId === created.requestId && frame.status !== "pending") void read(false);
        }),
      );
      stops.push(
        deps.setTimer(
          () => void read(true),
          Math.max(0, created.expiresAt - deps.now()) + SETTLE_GRACE_MS,
        ),
      );
      poll();
      abandon = () =>
        finish(null, () => reject(new UserRejectedRequestError(new Error("Cancelled"))));
    });
  }

  async function send(
    kind: SignRequestKind,
    payload: Parameters<PhoneSignRequesterDeps["api"]["createSignRequest"]>[2],
    computers: readonly PhoneSignComputer[],
  ) {
    abandon?.();
    // 建单在途时被取消：建单回来就当已放弃（手机上那条到期自动作废）。
    let cancelled = false;
    abandon = () => {
      cancelled = true;
    };
    const created = await deps.withAccess((token) =>
      deps.api.createSignRequest(token, kind, payload),
    );
    if (cancelled) throw new UserRejectedRequestError(new Error("Cancelled"));
    const decoded = decodePhoneSignPayload(kind, payload);
    publish({
      requestId: created.requestId,
      kind,
      expiresAt: created.expiresAt,
      status: "waiting",
      summary: decoded.ok ? decoded.summary : [],
      computers,
    });
    const signatures = await waitForOutcome(created);
    return { requestId: created.requestId, signatures };
  }

  return {
    async request(actions, kind, computers = []) {
      return send(kindOf(actions, kind), { actions }, computers);
    },
    async requestBotDelegation(authorization) {
      if (!decodePhoneSignPayload("botDelegation", { authorization }).ok)
        throw new PhoneSignUnsupportedError();
      await send("botDelegation", { authorization }, []);
    },
    async deliver(actions, kind) {
      const resolved = kindOf(actions, kind);
      await deps.withAccess((token) => deps.api.createSignRequest(token, resolved, { actions }));
    },
    cancel() {
      if (abandon) abandon();
      else if (pending !== null) publish(null);
    },
    getSnapshot: () => pending,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
