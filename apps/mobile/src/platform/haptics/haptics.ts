// 触觉单一门面（SIGLA-641 / SIGLA-618 裁决②前置条件 1）。
//
// 🔒 **全仓唯一 import `expo-haptics` 的文件**——屏与原语只准调下面四个语义 API（同 ADR-0063 对
// gorhom 的单门治法）。触觉一旦在多处开口子，后续 PR 会「顺手加一处」把它摊成震动器。
//
// 对外只给**意图**（成功 / 失败 / 选择 / 冲击），不给波形：iOS/Android 分流留在门面内部。
// Android 一律走 `performAndroidHapticsAsync` 的语义常量，**绝不用 `Vibrator`**——Android 官方
// 明示那会产生 buzzy haptics，且「choose no haptics over buzzy haptics」。
// → https://developer.android.com/develop/ui/views/haptics/haptics-principles
//
// 🔒 **fire-and-forget**：四个 API 全部同步返回 `void`，内部 `void` 掉 promise 并吞掉失败。
// 调用点大半在下单 / 撤单的反馈段上，触觉失败绝不能让金融写路径多一条异常出口。
import { Platform } from "react-native";
import {
  AndroidHaptics,
  impactAsync,
  ImpactFeedbackStyle,
  notificationAsync,
  NotificationFeedbackType,
  performAndroidHapticsAsync,
  selectionAsync,
} from "expo-haptics";

import { isHapticsEnabled } from "./hapticsPreference";

/** 失败的两档语义：动作被拒 vs 进行中的会话被打断（iOS 分 Error / Warning，Android 同为 Reject）。 */
export type HapticFailureKind = "rejected" | "interrupted";

/**
 * 选择的三档语义。iOS 一律 `selectionAsync()`（HIG 只有一种 selection generator）；
 * 差异全在 Android 的语义常量上。
 *
 * 曾有第四档 `step`（`Clock_Tick`，服务 ± 步进器），随 `Stepper` 原语一同删除（SIGLA-763）：
 * ± 步进已按 ADR-0136 决策 5 下岗，本仓再无「离散步进」动作。要加回先有消费点。
 */
export type HapticSelectionKind = "segment" | "toggleOn" | "toggleOff";

const ANDROID_SELECTION: Record<HapticSelectionKind, AndroidHaptics> = {
  segment: AndroidHaptics.Segment_Tick,
  toggleOn: AndroidHaptics.Toggle_On,
  toggleOff: AndroidHaptics.Toggle_Off,
};

/**
 * 触觉失败一律静默吞掉——刻意连 `console.warn` 都不打：它没有任何用户可执行的补救，而 slider
 * 跨档一次拖拽就能调本函数几十次，做成日志通道只会淹掉真正的错误。
 */
function swallowHapticFailure(): void {
  // 刻意留空，语义见上。
}

/**
 * 唯一执行口。两层守卫缺一不可：`.catch` 收异步 reject，`try` 收同步抛
 * （原生模块缺失 / 未注册时 expo 模块是同步抛的），两者都不能漏进调用方的栈。
 */
function fire(run: () => Promise<void>): void {
  if (!isHapticsEnabled()) return;
  try {
    void run().catch(swallowHapticFailure);
  } catch {
    swallowHapticFailure();
  }
}

/** 用户动作**成功落地**：完全成交 / 撤单成功 / TP-SL 提交成功。 */
export function hapticSuccess(): void {
  fire(() =>
    Platform.OS === "android"
      ? performAndroidHapticsAsync(AndroidHaptics.Confirm)
      : notificationAsync(NotificationFeedbackType.Success),
  );
}

/** 用户动作**没成**：被拒 / 抛错 / 被门挡下（`rejected`），或在途会话被中断（`interrupted`）。 */
export function hapticError(kind: HapticFailureKind = "rejected"): void {
  fire(() =>
    Platform.OS === "android"
      ? performAndroidHapticsAsync(AndroidHaptics.Reject)
      : notificationAsync(
          kind === "interrupted"
            ? NotificationFeedbackType.Warning
            : NotificationFeedbackType.Error,
        ),
  );
}

/** 用户在一串离散选项间**换了一个**：slider 跨档 / 方向切换 / 开关。高频，故用最轻档。 */
export function hapticSelection(kind: HapticSelectionKind = "segment"): void {
  fire(() =>
    Platform.OS === "android"
      ? performAndroidHapticsAsync(ANDROID_SELECTION[kind])
      : selectionAsync(),
  );
}

/** 动作被**受理但未终结**：部分成交 / 挂单成功 / 下拉刷新触发那一刻。 */
export function hapticImpact(): void {
  fire(() =>
    Platform.OS === "android"
      ? performAndroidHapticsAsync(AndroidHaptics.Confirm)
      : impactAsync(ImpactFeedbackStyle.Light),
  );
}
