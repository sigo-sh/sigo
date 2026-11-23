/**
 * 长按确认的计时状态机（SIGLA-1027 Hold to Close All Positions）——平台中立（无 DOM / RN API），
 * 两壳各自的长按按钮只把指针 / 键盘 / Pressable 事件接到 `start` / `cancel`、把 `progress` 画出来。
 *
 * 语义对齐官方 Close All 弹窗的长按键：按下起算，满时长触发**恰好一次** `onConfirm`；
 * 未满即松手（或离开 / 取消）进度归零、不提交；满时长后继续按住不重复提交，松手才复位。
 * 进度按真实流逝时间计算（`performance.now()` 差值，单调钟），不靠 tick 累加——后台节流时 interval 会漂。
 */
import { useEffect, useRef, useState } from "react";

/**
 * Close All 长按时长。官方 bundle 名义 `delayInSeconds={3}`，但实现是 50ms tick 每次 +0.1，
 * 墙钟实测约 1.5s——对齐用户实际体感取 1.5s。
 */
export const HOLD_TO_CLOSE_ALL_MS = 1500;

/** 进度刷新间隔（约一帧）；只影响进度条平滑度，不影响触发时刻的计算口径。 */
const TICK_MS = 16;

export interface UseHoldToConfirmOptions {
  readonly onConfirm: () => void;
  /** 为 true 时 `start` 无效；按住途中变 true 则复位且不提交。 */
  readonly disabled?: boolean;
}

export interface HoldToConfirm {
  /** 0 → 1 的长按进度。 */
  readonly progress: number;
  /** 按下（计时中 / 已提交未松手时重复调用无效）。 */
  readonly start: () => void;
  /** 松手 / 离开 / 取消：停表、进度归零。 */
  readonly cancel: () => void;
}

export function useHoldToConfirm({
  onConfirm,
  disabled = false,
}: UseHoldToConfirmOptions): HoldToConfirm {
  const [progress, setProgress] = useState(0);
  // 变 disabled（提交进 pending / 列表清空）即进度归零：渲染期按 prop 变化调整 state，不走 effect。
  const [prevDisabled, setPrevDisabled] = useState(disabled);
  if (disabled !== prevDisabled) {
    setPrevDisabled(disabled);
    if (disabled) setProgress(0);
  }
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 已提交、尚未松手：继续按住不重复提交。
  const firedRef = useRef(false);
  // 计时回调里读最新 disabled：按住途中变 disabled 要即时停表、不提交。
  const disabledRef = useRef(disabled);
  useEffect(() => {
    disabledRef.current = disabled;
    // 提交后按钮进 pending 被禁用，原生 disabled 元素收不到 pointerup / pressOut——
    // 不在这里放行，失败重开后下一次按下会被「已提交」挡住。
    if (disabled) firedRef.current = false;
  }, [disabled]);

  const stopTimer = () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  const cancel = () => {
    stopTimer();
    firedRef.current = false;
    setProgress(0);
  };

  const start = () => {
    if (disabled || timerRef.current !== null || firedRef.current) return;
    const startedAt = performance.now();
    // 自调度：下一拍 = min(一帧, 剩余时长)，到点那一拍恰好落在满时长上。
    const tick = () => {
      if (disabledRef.current) {
        cancel();
        return;
      }
      const elapsed = performance.now() - startedAt;
      if (elapsed >= HOLD_TO_CLOSE_ALL_MS) {
        timerRef.current = null;
        firedRef.current = true;
        setProgress(1);
        onConfirm();
        return;
      }
      setProgress(elapsed / HOLD_TO_CLOSE_ALL_MS);
      timerRef.current = setTimeout(tick, Math.min(TICK_MS, HOLD_TO_CLOSE_ALL_MS - elapsed));
    };
    timerRef.current = setTimeout(tick, Math.min(TICK_MS, HOLD_TO_CLOSE_ALL_MS));
  };

  // 卸载时停表（弹窗 / sheet 关闭时可能仍按着）。
  useEffect(() => stopTimer, []);

  return { progress, start, cancel };
}
