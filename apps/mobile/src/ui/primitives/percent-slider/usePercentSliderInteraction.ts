/* eslint-disable react-hooks/immutability -- RNGH worklets 必须原位写 Reanimated SharedValue，不是 React state。 */
/* eslint-disable react-hooks/refs -- ref 只在 layout effect 和手势事件回调内读取。 */
import { useEffect, useRef } from "react";
import { Gesture } from "react-native-gesture-handler";
import {
  runOnJS,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";

import {
  clampPercent,
  positionToPercent,
  snapToNotch,
} from "./percentSliderMath";

interface PercentSliderInteractionInput {
  readonly value: number;
  readonly onChange: (percent: number) => boolean | void;
  /** 外部身份变化时把视觉拉回受控值（旧手势不再视为有效）。 */
  readonly interactionIdentity?: string | undefined;
}

interface PercentSliderInteraction {
  readonly visualPercent: SharedValue<number>;
  /** 拖拽与点按的复合手势（Race：tap 不触发 pan 的激活条件，两者互不抢）。 */
  readonly gesture: ReturnType<typeof Gesture.Race>;
  readonly setTrackWidth: (width: number) => void;
}

/** 点轨道跳档专用：唯一精确选档手段，仍吸附。 */
function percentAtPosition(x: number, trackWidth: number): number {
  "worklet";
  return snapToNotch(positionToPercent(x, trackWidth));
}

/**
 * 手势期间只在 UI 线程写视觉值；变档时通过 `runOnJS` 把最终百分比交回公开编辑入口。
 * 回调被拒绝（返回 false）时视觉恢复受控值。
 */
export function usePercentSliderInteraction({
  value,
  onChange,
  interactionIdentity,
}: PercentSliderInteractionInput): PercentSliderInteraction {
  const initialPercent = clampPercent(value || 0);
  const visualPercent = useSharedValue(initialPercent);
  const externalPercent = useSharedValue(initialPercent);
  const trackWidth = useSharedValue(0);
  const isDragging = useSharedValue(false);
  const gestureCommitted = useSharedValue(false);
  const lastCommittedPercent = useSharedValue<number | null>(null);
  const callbackRef = useRef(onChange);

  useEffect(() => {
    callbackRef.current = onChange;
  }, [onChange]);

  // 受控值（或外部身份）变化时同步视觉；拖拽中不抢手指位置。
  useEffect(() => {
    const next = clampPercent(value || 0);
    externalPercent.value = next;
    if (!isDragging.value) visualPercent.value = next;
  }, [value, interactionIdentity, externalPercent, visualPercent, isDragging]);

  const commitPercent = (percent: number) => {
    if (callbackRef.current(percent) === false)
      visualPercent.value = externalPercent.value;
  };

  const selectPercent = (percent: number) => {
    visualPercent.value = percent;
    commitPercent(percent);
  };

  const pan = Gesture.Pan()
    .onBegin((event) => {
      isDragging.value = true;
      gestureCommitted.value = false;
      const percent = percentAtPosition(event.x, trackWidth.value);
      visualPercent.value = percent;
      lastCommittedPercent.value = null;
    })
    .onUpdate((event) => {
      const percent = positionToPercent(event.x, trackWidth.value);
      visualPercent.value = percent;
      if (percent === lastCommittedPercent.value) return;
      lastCommittedPercent.value = percent;
      runOnJS(commitPercent)(percent);
    })
    .onEnd((event, success) => {
      if (!success) return;
      const percent = positionToPercent(event.x, trackWidth.value);
      visualPercent.value = percent;
      isDragging.value = false;
      gestureCommitted.value = true;
      if (percent !== lastCommittedPercent.value) {
        lastCommittedPercent.value = percent;
        runOnJS(commitPercent)(percent);
      }
    })
    .onFinalize(() => {
      if (gestureCommitted.value) return;
      isDragging.value = false;
      visualPercent.value = externalPercent.value;
    });

  const tap = Gesture.Tap().onEnd((event, success) => {
    if (!success) return;
    runOnJS(selectPercent)(percentAtPosition(event.x, trackWidth.value));
  });

  const setTrackWidth = (width: number) => {
    trackWidth.value = width;
  };

  return { visualPercent, gesture: Gesture.Race(pan, tap), setTrackWidth };
}

/* eslint-enable react-hooks/immutability -- 结束 Reanimated SharedValue 窄豁免。 */
/* eslint-enable react-hooks/refs -- 结束 RNGH 回调 ref 窄豁免。 */
