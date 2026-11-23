import { randomDeviceAgentName } from "../../domain/device-sessions/deviceAgentName";
import type {
  IssuedPairing,
  PairingWebFrame,
  RedeemedPairing,
} from "../../domain/pairing/computerPairing.types";
import { PAIRING_TTL_MS } from "../../domain/pairing/pairing";
import { issuePairing } from "../../domain/pairing/pairingCredentials";
import { userApiErrorKindOf } from "../../domain/userApiError";
import type { ComputerApi } from "../../infrastructure/http/computerApi";

/**
 * Web / 桌面的扫码登录面（ADR-0207 §3 §4 及修订 2026-11-06，ADR-0208 §1 §5）：React-free 状态机，壳只订阅快照与渲染。
 *
 *   本机出码（同步，当帧就有二维码）→ 后台依次：生成设备 agent → 登记 → 连配对实时通道 →
 *   手机扫码（Web 只知道「已扫」，不知道是谁）→ 手机在原生确认窗签完 →
 *   Web 兑换设备会话，交壳落盘 agent key / 会话并把手机已签的 action 提交 HL → 登录成功。
 *
 * - 码 2 分钟一换：先按本机时钟起算，登记返回后以 server 的到期时间为准。弹窗开着且标签页可见、在线时到期静默换新；
 *   否则停在「已过期」，等用户点「换一个码」。
 * - 登记在途不加任何提示；网络错误 / 5xx 后台重试至多 2 次（码不变），限流 / 4xx / 重试用尽 ⇒ 错误态。
 * - 手机取消 → 自动换新码并提示「已在手机上取消」；Web 取消（不是我扫的）→ 作废并换新码。
 * - 每次出码一个 epoch：旧码晚到的帧、定时器、请求结果一律丢弃；已登记成功的旧码照旧通知 server 作废。
 */

export type ComputerPairingSnapshot =
  | { readonly status: "idle" }
  | {
      readonly status: "showing";
      readonly pairUrl: string;
      readonly expiresAt: number;
      /** 上一个码被手机取消、这是自动换的新码：壳在码上方提示一行。 */
      readonly cancelledOnPhone: boolean;
    }
  /** 已扫码（含手机签完、兑换在途）：不带任何账户 / 手机信息（ADR-0208 §2）。 */
  | { readonly status: "scanned" }
  | { readonly status: "done"; readonly funded: boolean; readonly sessionExpiresAt: number }
  | { readonly status: "expired" }
  | { readonly status: "error" };

export interface PairingSocketListener {
  readonly onFrame: (frame: PairingWebFrame) => void;
  /** 连接断开（非本端主动关闭）。 */
  readonly onClose: () => void;
}

export interface ComputerPairingDeps<K extends { readonly address: string }> {
  readonly api: Pick<ComputerApi, "registerPairing" | "cancelPairing" | "redeemPairing">;
  readonly client: "web" | "desktop";
  /** 二维码链接的站点 origin（手机认的 Sigla 站点，按网络各一），不带结尾斜杠。 */
  readonly pairingLinkOrigin: string;
  /** 打开配对实时通道；返回关闭函数。 */
  readonly watch: (pairing: IssuedPairing, listener: PairingSocketListener) => () => void;
  /** 本机新生成一把设备 agent（只在内存，兑换后由 `complete` 落盘）。 */
  readonly createAgentKey: () => Promise<K>;
  /** [0, bound) 的 CSPRNG 整数。 */
  readonly randomIndex: (bound: number) => number;
  /**
   * 兑换成功后交壳：落盘 agent key 与设备会话、提交手机已签的 action。抛错 = 登录未完成。
   * 返回 HL 是否接受了设备 agent 授权（成功页「交易已开启」只认这个，不认手机签了没有）。
   */
  readonly complete: (
    redeemed: RedeemedPairing,
    agentKey: K,
  ) => Promise<{ readonly tradingEnabled: boolean }>;
  /** 码到期时能否静默换新（标签页可见且在线）。 */
  readonly canAutoRefresh: () => boolean;
  readonly now: () => number;
  readonly setTimer: (callback: () => void, delayMs: number) => () => void;
}

export interface ComputerPairing {
  readonly getSnapshot: () => ComputerPairingSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  /** 同步出一个新码并进入 `showing`（首次打开 / 换一个码 / 重试）；登记等在后台进行。 */
  readonly start: () => void;
  /** 「不是我扫的」：作废当前配对并换一个新码（兑换在途时不作废）。 */
  readonly cancel: () => void;
  /** 关闭弹窗：作废在途配对、停掉一切定时器与连接。 */
  readonly dispose: () => void;
}

const MAX_SOCKET_RETRIES = 3;
const SOCKET_RETRY_MS = 1_000;
/** 登记可恢复失败后的退避：第 n 次重试前等 `REGISTER_RETRY_MS[n - 1]`，用尽即错误态。 */
const REGISTER_RETRY_MS = [500, 1_500] as const;

interface Attempt<K> {
  readonly epoch: number;
  readonly pairing: IssuedPairing;
  /** server 已认得这个码：之后作废要通知 server。 */
  registered: boolean;
  agentKey: K | null;
  closeSocket: (() => void) | null;
  cancelTimer: (() => void) | null;
  /** 登记重试的退避定时器（与到期定时器各管各的）。 */
  cancelRetry: (() => void) | null;
  socketRetries: number;
  /** 手机已签、兑换在途：会话已在 server 签发，取消 / 关窗都不再作废。 */
  redeeming: boolean;
}

/** server 到期与本机时钟差得离谱（本机时钟偏快 / 偏慢）就不校正，沿用本机起算，免得到期定时器当场触发、反复换码。 */
const MAX_CLOCK_SKEW_MS = 30_000;

function isPlausibleServerExpiry(expiresAt: number, now: number): boolean {
  return expiresAt > now && expiresAt <= now + PAIRING_TTL_MS + MAX_CLOCK_SKEW_MS;
}

/** 网络错误 / 5xx 才值得原样再登记一次；限流、4xx（含编号被占 409）、解不出响应都不可恢复。 */
function isRetryableRegistration(error: unknown): boolean {
  const kind = userApiErrorKindOf(error);
  return kind === "network" || kind === "server" || kind === "unavailable";
}

export function createComputerPairing<K extends { readonly address: string }>(
  deps: ComputerPairingDeps<K>,
): ComputerPairing {
  let snapshot: ComputerPairingSnapshot = { status: "idle" };
  const listeners = new Set<() => void>();
  let epoch = 0;
  let attempt: Attempt<K> | null = null;

  function set(next: ComputerPairingSnapshot): void {
    snapshot = next;
    for (const listener of listeners) listener();
  }

  function cancelOnServer(pairing: IssuedPairing): void {
    void deps.api.cancelPairing(pairing.pairingId, pairing.webSecret).catch(() => undefined);
  }

  function release(current: Attempt<K> | null, notifyServer: boolean): void {
    if (!current) return;
    current.closeSocket?.();
    current.cancelTimer?.();
    current.cancelRetry?.();
    current.closeSocket = null;
    current.cancelTimer = null;
    current.cancelRetry = null;
    if (notifyServer && current.registered) cancelOnServer(current.pairing);
  }

  const isCurrent = (current: Attempt<K>) => attempt === current;

  function settleExpired(current: Attempt<K>): void {
    if (!isCurrent(current)) return;
    if (snapshot.status === "showing" && deps.canAutoRefresh()) {
      start();
      return;
    }
    // 码已过期（server 侧同样到期），不必作废；退出 epoch，让在途登记的晚到结果被丢弃。
    release(current, false);
    attempt = null;
    set({ status: "expired" });
  }

  function armExpiry(current: Attempt<K>, expiresAt: number): void {
    current.cancelTimer?.();
    current.cancelTimer = deps.setTimer(
      () => settleExpired(current),
      Math.max(0, expiresAt - deps.now()),
    );
  }

  async function finish(current: Attempt<K>): Promise<void> {
    const { pairing, agentKey } = current;
    if (!agentKey) return;
    release(current, false);
    current.redeeming = true;
    try {
      const redeemed = await deps.api.redeemPairing(pairing.pairingId, pairing.webSecret);
      if (!isCurrent(current)) return;
      const { tradingEnabled } = await deps.complete(redeemed, agentKey);
      if (!isCurrent(current)) return;
      attempt = null;
      set({ status: "done", funded: tradingEnabled, sessionExpiresAt: redeemed.sessionExpiresAt });
    } catch {
      if (isCurrent(current)) set({ status: "error" });
    }
  }

  function onFrame(current: Attempt<K>, frame: PairingWebFrame): void {
    if (!isCurrent(current)) return;
    current.socketRetries = 0;
    switch (frame.status) {
      case "created":
        return;
      case "scanned":
        set({ status: "scanned" });
        return;
      case "signed":
        if (snapshot.status !== "scanned") set({ status: "scanned" });
        void finish(current);
        return;
      case "redeemed":
        return;
      case "expired":
        settleExpired(current);
        return;
      case "voided":
        // 手机取消：配对已在 server 作废，直接换码并提示；其余作废（本端取消已先断开，收不到）同样换码。
        release(current, false);
        attempt = null;
        start({ cancelledOnPhone: frame.reason === "declined" });
        return;
    }
  }

  function connect(current: Attempt<K>): void {
    current.closeSocket = deps.watch(current.pairing, {
      onFrame: (frame) => onFrame(current, frame),
      onClose: () => {
        if (!isCurrent(current) || current.closeSocket === null) return;
        current.closeSocket = null;
        if (current.socketRetries >= MAX_SOCKET_RETRIES) {
          fail(current);
          return;
        }
        current.socketRetries += 1;
        const cancelRetry = deps.setTimer(() => {
          if (isCurrent(current) && current.closeSocket === null) connect(current);
        }, SOCKET_RETRY_MS);
        const cancelExpiry = current.cancelTimer;
        current.cancelTimer = () => {
          cancelRetry();
          cancelExpiry?.();
        };
      },
    });
  }

  function fail(current: Attempt<K>): void {
    if (!isCurrent(current)) return;
    release(current, false);
    set({ status: "error" });
  }

  /** 登记本机出的码；可恢复失败按退避重登同一个码（同编号同密钥重放在 server 幂等）。 */
  async function register(current: Attempt<K>, agentKey: K, agentName: string, retryIndex: number) {
    const { pairing } = current;
    try {
      const { expiresAt } = await deps.api.registerPairing(pairing.pairingId, {
        webSecret: pairing.webSecret,
        client: deps.client,
        agentAddress: agentKey.address,
        agentName,
      });
      if (!isCurrent(current)) {
        // 换码 / 关窗时登记还在途：server 已认得这个旧码，作废它。
        cancelOnServer(pairing);
        return;
      }
      current.registered = true;
      if (isPlausibleServerExpiry(expiresAt, deps.now())) {
        if (snapshot.status === "showing" && snapshot.expiresAt !== expiresAt)
          set({ ...snapshot, expiresAt });
        armExpiry(current, expiresAt);
      }
      connect(current);
    } catch (error) {
      if (!isCurrent(current)) return;
      const backoff = REGISTER_RETRY_MS[retryIndex];
      if (backoff === undefined || !isRetryableRegistration(error)) {
        fail(current);
        return;
      }
      current.cancelRetry = deps.setTimer(() => {
        current.cancelRetry = null;
        if (isCurrent(current)) void register(current, agentKey, agentName, retryIndex + 1);
      }, backoff);
    }
  }

  async function prepare(current: Attempt<K>): Promise<void> {
    let agentKey: K;
    try {
      agentKey = await deps.createAgentKey();
    } catch {
      fail(current);
      return;
    }
    if (!isCurrent(current)) return;
    current.agentKey = agentKey;
    await register(current, agentKey, randomDeviceAgentName(deps.randomIndex), 0);
  }

  function start(options: { readonly cancelledOnPhone?: boolean } = {}): void {
    release(attempt, true);
    epoch += 1;
    const current: Attempt<K> = {
      epoch,
      pairing: issuePairing(deps.pairingLinkOrigin),
      registered: false,
      agentKey: null,
      closeSocket: null,
      cancelTimer: null,
      cancelRetry: null,
      socketRetries: 0,
      redeeming: false,
    };
    attempt = current;
    const expiresAt = deps.now() + PAIRING_TTL_MS;
    set({
      status: "showing",
      pairUrl: current.pairing.pairUrl,
      expiresAt,
      cancelledOnPhone: options.cancelledOnPhone === true,
    });
    armExpiry(current, expiresAt);
    void prepare(current);
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: () => start(),
    cancel() {
      if (attempt?.redeeming) return;
      start();
    },
    dispose() {
      // 兑换在途就让它跑完（会话已在 server 签发）；其余一律作废。
      if (!attempt?.redeeming) {
        release(attempt, attempt !== null);
        attempt = null;
      }
      listeners.clear();
    },
  };
}
