/** 启动检查一次，之后每 4 小时一次（ADR-0210 §7）。 */
export const APP_UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

/**
 * 自动更新的节奏与「已下载版本」状态，不碰 electron-updater（装配在 appUpdatesIpc.ts）：
 *
 * - `check` = 一轮「检查 + 后台下载」。上一轮还没跑完（慢网下载中）时到点跳过，不叠第二个下载。
 * - 检查失败（断网 / feed 不可达）只经 `onError` 上报，下个间隔照常再查。
 * - electron-updater 每轮检查发现同一版本都会再报「下好了」，只有新版本才 `notifyReady`，免得每 4 小时重弹提示。
 */
export function createAppUpdates(options: {
  check: () => Promise<unknown>;
  notifyReady: (version: string) => void;
  intervalMs: number;
  onError?: (error: unknown) => void;
}): {
  start: () => void;
  stop: () => void;
  /** 立即跑一轮（最低版本闸拒了本版本时，ADR-0319 §6）；上一轮未完则忽略。 */
  checkNow: () => void;
  downloaded: (version: string) => void;
  readyVersion: () => string | null;
} {
  const { check, notifyReady, intervalMs, onError } = options;
  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlight = false;
  let ready: string | null = null;

  const runCheck = () => {
    if (inFlight) return;
    inFlight = true;
    void check()
      .catch((error: unknown) => onError?.(error))
      .finally(() => {
        inFlight = false;
      });
  };

  return {
    start: () => {
      if (timer) return;
      runCheck();
      timer = setInterval(runCheck, intervalMs);
    },
    stop: () => {
      if (timer) clearInterval(timer);
      timer = null;
    },
    checkNow: runCheck,
    downloaded: (version) => {
      if (version === ready) return;
      ready = version;
      notifyReady(version);
    },
    readyVersion: () => ready,
  };
}
