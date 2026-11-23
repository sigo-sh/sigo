/**
 * 电脑侧盯住本机设备会话（ADR-0207 §6，SIGLA-1705）：手机把这台电脑登出 / 撤销后，本机会话要立即失效，
 * 而不是等下一次碰 users API 才发现。
 *
 * - 主路径：inbox 实时通道（与待签结局同一条）推「会话已结束」，server 随即以 4401 关通道。
 * - 通道意外断开：先现查一次会话（失效 ⇒ 结束），仍有效就退避重连（2 秒起、翻倍、封顶 60 秒）。
 * - 回到前台 / 重新联网：壳调 `check()` 现查一次。
 *
 * 网络错误不算登出：只有 server 明确判会话无效才结束。React-free。
 */

export interface SessionChannelListener {
  /** server 推「本会话已结束」（或以 4401 关通道）。 */
  readonly onEnded: () => void;
  /** 通道断开（不是本机关的）。 */
  readonly onClose: () => void;
}

export interface ComputerSessionWatchDeps {
  /** 本机设备会话当场可用的 access token（ADR-0249：只在会话 controller 内存，过期则静默刷新）；没有 ⇒ null。 */
  readonly token: () => Promise<string | null>;
  /** 开实时通道，返回关闭函数。 */
  readonly open: (token: string, listener: SessionChannelListener) => () => void;
  /** 现查会话：有效 ⇒ true，server 判无效（刷新也被拒）⇒ false，网络错误抛。 */
  readonly verify: () => Promise<boolean>;
  /** 会话已结束：壳清本机会话与 agent key。只报一次。 */
  readonly onEnded: () => void;
  readonly setTimer: (callback: () => void, delayMs: number) => () => void;
}

export interface ComputerSessionWatch {
  readonly start: () => void;
  readonly stop: () => void;
  readonly check: () => void;
}

const FIRST_RETRY_MS = 2_000;
const MAX_RETRY_MS = 60_000;

export function createComputerSessionWatch(deps: ComputerSessionWatchDeps): ComputerSessionWatch {
  let running = false;
  let closeChannel: (() => void) | null = null;
  let cancelTimer: (() => void) | null = null;
  let retryMs = FIRST_RETRY_MS;

  function teardown() {
    closeChannel?.();
    closeChannel = null;
    cancelTimer?.();
    cancelTimer = null;
  }

  function stop() {
    running = false;
    teardown();
  }

  function ended() {
    if (!running) return;
    stop();
    deps.onEnded();
  }

  async function verify(): Promise<boolean | null> {
    try {
      return await deps.verify();
    } catch {
      return null;
    }
  }

  async function connect() {
    let token: string | null;
    try {
      token = await deps.token();
    } catch {
      token = null;
    }
    // 取 token 期间被停掉 / 已开过：不再开第二条通道。
    if (!running || token === null || closeChannel !== null) return;
    let live = true;
    closeChannel = deps.open(token, {
      onEnded: () => {
        if (live) ended();
      },
      onClose: () => {
        if (!live) return;
        live = false;
        closeChannel = null;
        void verify().then((valid) => {
          if (!running) return;
          if (valid === false) {
            ended();
            return;
          }
          if (valid === true) retryMs = FIRST_RETRY_MS;
          const delay = retryMs;
          retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
          cancelTimer = deps.setTimer(() => {
            cancelTimer = null;
            void connect();
          }, delay);
        });
      },
    });
    const close = closeChannel;
    closeChannel = () => {
      live = false;
      close();
    };
  }

  return {
    start() {
      if (running) return;
      running = true;
      retryMs = FIRST_RETRY_MS;
      void connect();
    },
    stop,
    check() {
      if (!running) return;
      void verify().then((valid) => {
        if (valid === false) ended();
      });
    },
  };
}
