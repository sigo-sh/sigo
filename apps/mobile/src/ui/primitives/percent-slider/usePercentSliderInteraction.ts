/* eslint-disable react-hooks/immutability -- RNGH worklets必须原位写Reanimated SharedValue，不是React state。 */
/* eslint-disable react-hooks/refs -- ref只在layout effect和手势/runOnJS事件回调内读取；规则不识别RNGH builder。 */
import { useLayoutEffect, useRef, useState } from "react";
import { Gesture } from "react-native-gesture-handler";
import { runOnJS, useSharedValue, type SharedValue } from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";

import { hapticSelection } from "../../../platform/haptics/haptics";
import { clampPercent, notchInBand, positionToPercent, snapToNotch } from "./percentSliderMath";

interface PercentSliderInteractionInput {
  readonly value: number;
  readonly onChange: (percent: number) => boolean | void;
}

interface PercentSliderInteraction {
  readonly visualPercent: SharedValue<number>;
  /** 拖拽与点按的复合手势（Race：tap 不触发 pan 的激活条件，两者互不抢） */
  readonly gesture: ReturnType<typeof Gesture.Race>;
  readonly setTrackWidth: (width: number) => void;
}

function synchronizeExternalPercent(
  externalPercent: SharedValue<number>,
  visualPercent: SharedValue<number>,
  isDragging: SharedValue<boolean>,
  percent: number,
): void {
  "worklet";
  externalPercent.value = percent;
  if (!isDragging.value) visualPercent.value = percent;
}

function restoreRejectedPercent(
  isDragging: SharedValue<boolean>,
  externalPercent: SharedValue<number>,
  visualPercent: SharedValue<number>,
): void {
  "worklet";
  if (isDragging.value) return;
  visualPercent.value = externalPercent.value;
}

/** 点轨道跳档专用：唯一精确选档手段，仍吸附（SIGLA-805 稿删了文字档位行）。 */
function percentAtPosition(x: number, trackWidth: number): number {
  "worklet";
  return snapToNotch(positionToPercent(x, trackWidth));
}

/** UI-thread 只持有 0..100 几何；结束时才把最终百分比交回公开编辑入口。 */
export function usePercentSliderInteraction({
  value,
  onChange,
}: PercentSliderInteractionInput): PercentSliderInteraction {
  const initialPercent = clampPercent(value || 0);
  const visualPercent = useSharedValue(initialPercent);
  const externalPercent = useSharedValue(initialPercent);
  const trackWidth = useSharedValue(0);
  const isDragging = useSharedValue(false);
  const gestureExternalRevision = useSharedValue(0);
  const gestureCommitted = useSharedValue(false);
  // 🔴 跨档触觉的去重位（SIGLA-641）：`onUpdate` 是 UI 线程 worklet、每帧都跑，不记住「上一帧在哪档」
  // 就会每帧 runOnJS 一次触觉 = 震动器。null = 当前落在两档之间。
  const lastNotch = useSharedValue<number | null>(null);
  // 拖拽期实时提交的去重位（SIGLA-805）：`onUpdate` 每帧都跑，但百分比是整数，同一个整数点上
  // 反复 `runOnJS` 就是白跑一轮 React 重渲 + order ticket 重算。null = 本次手势还没提交过。
  const lastCommittedPercent = useSharedValue<number | null>(null);
  const callbackRef = useRef(onChange);
  const isMountedRef = useRef(true);
  // 提交令牌（SIGLA-1164）：`commitPercent` 调 `onChange` 之前置位，回流那次代际推进归本手势所有。
  // 不比较「回流值 === 提交值」——派生值经 lot 截断 / 取整后常回不到同一个整数（提交 6 回流 5），
  // 等式认领失败会让旧代际守卫吞掉本次手势其后的全部提交。
  const pendingCommitClaimRef = useRef(false);
  // 手势结束后要把视觉对齐受控值：须保证至少再 commit 一次渲染，才能在回流落地后跑对齐。
  const [settleTick, setSettleTick] = useState(0);
  const settlePendingRef = useRef(false);
  const [externalBinding, setExternalBinding] = useState({
    percent: initialPercent,
    revision: 0,
  });
  const nextExternalBinding =
    externalBinding.percent === initialPercent
      ? externalBinding
      : {
          percent: initialPercent,
          revision: externalBinding.revision + 1,
        };
  if (nextExternalBinding !== externalBinding) {
    // 这是无法从当前 value 派生的输入代际；条件更新会在 commit 前重启本次 render。
    setExternalBinding(nextExternalBinding);
  }
  const externalRevision = nextExternalBinding.revision;
  const externalRevisionRef = useRef(externalRevision);

  useLayoutEffect(() => {
    externalRevisionRef.current = externalRevision;
    // 🔴 拖拽期实时提交（SIGLA-805）的必要配套：每提交一次，受控值就回流成新代际，若不认领
    // 这次代际，`commitPercent` 的「旧代际一律丢弃」守卫会把本次手势后续每一帧都挡掉——
    // 表现为「拖动时只更新一次就不动了」。判据是「本次代际推进由我们刚交出去的提交引起」（令牌），
    // 不依赖回流值与提交值相等。
    if (pendingCommitClaimRef.current) {
      pendingCommitClaimRef.current = false;
      gestureExternalRevision.value = externalRevision;
    }
  }, [externalRevision, gestureExternalRevision]);

  useLayoutEffect(() => {
    callbackRef.current = onChange;
  }, [onChange]);

  useLayoutEffect(() => {
    isMountedRef.current = true;
    scheduleOnUI(
      synchronizeExternalPercent,
      externalPercent,
      visualPercent,
      isDragging,
      initialPercent,
    );
    return () => {
      isMountedRef.current = false;
    };
  }, [externalPercent, initialPercent, isDragging, visualPercent]);

  // 手势结束后视觉以受控值为准（SIGLA-1164）：回流值与手指位置不同（派生值取整 / lot 截断）、
  // 又恰好没触发 `initialPercent` 变化时，`synchronizeExternalPercent` 不会跑，滑块会停在手指处。
  useLayoutEffect(() => {
    if (!settlePendingRef.current) return;
    settlePendingRef.current = false;
    // 令牌随手势收口：提交后受控值没推进代际（钳制 / 同值）时不留给之后的外部编辑误认领。
    pendingCommitClaimRef.current = false;
    scheduleOnUI(restoreRejectedPercent, isDragging, externalPercent, visualPercent);
  }, [settleTick, externalPercent, isDragging, visualPercent]);

  const settleAfterGesture = () => {
    if (!isMountedRef.current) return;
    settlePendingRef.current = true;
    setSettleTick((tick) => tick + 1);
  };

  const commitPercent = (percent: number, startedExternalRevision: number) => {
    if (!isMountedRef.current || startedExternalRevision !== externalRevisionRef.current) return;
    pendingCommitClaimRef.current = true;
    if (callbackRef.current(percent) !== false) return;
    pendingCommitClaimRef.current = false;
    scheduleOnUI(restoreRejectedPercent, isDragging, externalPercent, visualPercent);
  };
  // 🔴 必须声明在下面的手势 worklet **之前**（SIGLA-678）：worklet 捕获按源序快照。
  const resetCommittedBaseline = () => {
    pendingCommitClaimRef.current = false;
  };
  const pan = Gesture.Pan()
    .onBegin((event) => {
      isDragging.value = true;
      gestureCommitted.value = false;
      gestureExternalRevision.value = externalRevision;
      // 按下这一刻还不知道最终是 tap 还是 pan，视觉基线仍用吸附值（与 tap 分支的 percentAtPosition
      // 一致）——若最终判定是 tap，视觉不会先跳到连续位置、松手又被拉回吸附值，产生多余的一帧跳变。
      // 只有真的拖动（onUpdate 跑起来）才切到连续值，不吸附的体验只对「确实在拖」的那部分负责。
      const percent = percentAtPosition(event.x, trackWidth.value);
      visualPercent.value = percent;
      // 按下只建立基线、不发触觉：「跨档」指的是按下**之后**才跨过去的那些档。
      lastNotch.value = notchInBand(percent);
      runOnJS(resetCommittedBaseline)();
      // 按下**不提交**：手指落下还没动时这可能只是一次 tap（pan 未激活即回滚），提交了就成了误改。
      lastCommittedPercent.value = null;
    })
    .onUpdate((event) => {
      const percent = positionToPercent(event.x, trackWidth.value);
      visualPercent.value = percent;
      const notch = notchInBand(percent);
      if (notch !== lastNotch.value) {
        lastNotch.value = notch;
        if (notch !== null) runOnJS(hapticSelection)();
      }
      // 拖拽期实时提交（SIGLA-805）：数量框与下单按钮副标要跟着手指走，不能等松手才跳一下。
      // 视觉仍走 UI 线程、不等 JS 这一跳，所以轨道跟手性不受影响。
      if (percent === lastCommittedPercent.value) return;
      lastCommittedPercent.value = percent;
      runOnJS(commitPercent)(percent, gestureExternalRevision.value);
    })
    .onEnd((event, success) => {
      if (!success) return;
      const percent = positionToPercent(event.x, trackWidth.value);
      visualPercent.value = percent;
      isDragging.value = false;
      gestureCommitted.value = true;
      // 松手值与最后一次实时提交相同就不再发一遍——那是一次白跑的重算。
      if (percent !== lastCommittedPercent.value) {
        lastCommittedPercent.value = percent;
        runOnJS(commitPercent)(percent, gestureExternalRevision.value);
      }
      runOnJS(settleAfterGesture)();
    })
    .onFinalize(() => {
      if (gestureCommitted.value) return;
      isDragging.value = false;
      visualPercent.value = externalPercent.value;
    });

  // 🔴 必须声明在下面那只 tap worklet **之前**（SIGLA-678 的同一条纪律）：worklet 捕获是按源序的
  // 值快照，排在后面就快照到 undefined。
  const selectPercent = (percent: number, startedExternalRevision: number) => {
    visualPercent.value = percent;
    // 点已经选中的那档不震——没换选项就没有「选择变化」可反馈（同 `SideToggle`）。
    if (percent !== initialPercent) hapticSelection();
    commitPercent(percent, startedExternalRevision);
    settleAfterGesture();
  };

  // 点轨道即跳档（SIGLA-805）：稿删了文字档位行，精确跳档只剩这条路。**裸 Pan 补不了**——
  // 纯 tap 不满足 pan 的激活条件，`onEnd` 根本不跑，走 `onFinalize` 把视觉回滚回原值。
  const tap = Gesture.Tap().onEnd((event, success) => {
    if (!success) return;
    runOnJS(selectPercent)(percentAtPosition(event.x, trackWidth.value), externalRevision);
  });

  const setTrackWidth = (width: number) => {
    trackWidth.value = width;
  };

  return { visualPercent, gesture: Gesture.Race(pan, tap), setTrackWidth };
}

/* eslint-enable react-hooks/immutability -- 结束Reanimated SharedValue窄豁免。 */
/* eslint-enable react-hooks/refs -- 结束RNGH回调ref窄豁免。 */
