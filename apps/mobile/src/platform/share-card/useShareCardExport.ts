// 分享卡导出的**卡外**编排（ADR-0099：卡内恒定英文，卡外照常 i18n + 本壳主题）。
//
// 两件事：① 重入守卫——快速连点不得并发出图 / 并发弹面板（同 `reverseDirect` 的 ref 守卫形态，
// 因为 disabled 只在下一帧生效，挡不住同一帧的第二次点击）；② 把 `shareCardImage` 的结果判别式
// 映成一条 toast。`canceled`（用户关掉系统面板）**不出反馈**——那是正常结果，不是失败。
//
// 分享 sheet 操作完仍开着 ⇒ 反馈一律 `whileSheetOpen: "show"` 立即盖在 sheet 上；走默认 defer 会被
// 扣到 sheet 关闭才冒出来（SIGLA-917）。
import { useRef, useState } from "react";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { notify, type FeedbackSeverity, type NotifyToast } from "../feedback/feedback";
import {
  saveShareCardImage,
  shareCardImageViaSystemSheet,
  type ShareCardExportOutcome,
  type ShareCardShareOptions,
  type ShareCardTarget,
} from "./shareCardImage";

export interface ShareCardExport {
  /** 出图/分享进行中：按钮据此置灰（守卫本身靠 ref，不靠这个状态）。 */
  readonly isBusy: boolean;
  /** 属性形态而非方法签名：调用方 `onPress={exporter.saveImage}` 直接传引用，方法签名会打红 unbound-method。 */
  readonly saveImage: () => void;
  readonly shareImage: () => void;
}

interface ShareCardFeedback {
  readonly message: string;
  readonly severity: FeedbackSeverity;
}

/** 结果 → 反馈（文案 + severity）；返回 null 表示这条结果**刻意不出反馈**。 */
function shareCardFeedback(i18n: I18n, outcome: ShareCardExportOutcome): ShareCardFeedback | null {
  switch (outcome.kind) {
    case "saved":
      return { message: i18n._(msg`Image saved to your photos`), severity: "success" };
    case "shared":
    case "canceled":
      // 分享成功由系统面板自己反馈；取消是正常结果，安静收场。
      return null;
    case "permissionDenied":
      return {
        message: i18n._(msg`Allow photo access in Settings to save the image`),
        severity: "warning",
      };
    case "captureFailed":
      return {
        message: i18n._(msg`The image couldn't be created. Please try again.`),
        severity: "error",
      };
    case "saveFailed":
      return {
        message: i18n._(msg`The image couldn't be saved. Please try again.`),
        severity: "error",
      };
    case "shareFailed":
      return {
        message: i18n._(msg`The image couldn't be shared. Please try again.`),
        severity: "error",
      };
  }
}

function publish(notifyToast: NotifyToast, feedback: ShareCardFeedback | null): void {
  if (feedback !== null)
    notifyToast(feedback.message, feedback.severity, { whileSheetOpen: "show" });
}

// 抽出组件体外：React Compiler 不支持组件体内的 async + try/finally，内联会让整个 hook bail。
async function runExport(
  guard: { current: boolean },
  setBusy: (busy: boolean) => void,
  i18n: I18n,
  notify: NotifyToast,
  target: ShareCardTarget | null,
  run: (target: ShareCardTarget) => Promise<ShareCardExportOutcome>,
): Promise<void> {
  if (guard.current) return;
  // 卡还没挂上（ref 未绑）就点不出图——按「生成失败」反馈，不静默吞掉这次点击。
  if (target === null) {
    publish(notify, shareCardFeedback(i18n, { kind: "captureFailed" }));
    return;
  }
  guard.current = true;
  setBusy(true);
  try {
    publish(notify, shareCardFeedback(i18n, await run(target)));
  } finally {
    guard.current = false;
    setBusy(false);
  }
}

/**
 * @param readTarget 取卡面视图节点（`captureRef` 的目标）。收读函数而非 ref 对象，
 *   是为了让「点击那一刻卡还没挂上」这条路径可判可测。
 * @param shareOptions 系统分享的附加项（随图文字，见 `shareCardImageViaSystemSheet`）；存相册不带。
 */
export function useShareCardExport(
  readTarget: () => ShareCardTarget | null,
  shareOptions: ShareCardShareOptions = {},
): ShareCardExport {
  const { i18n } = useLingui();
  const busyRef = useRef(false);
  const [isBusy, setIsBusy] = useState(false);

  return {
    isBusy,
    saveImage: () => {
      void runExport(busyRef, setIsBusy, i18n, notify, readTarget(), saveShareCardImage);
    },
    shareImage: () => {
      void runExport(busyRef, setIsBusy, i18n, notify, readTarget(), (target) =>
        shareCardImageViaSystemSheet(target, shareOptions),
      );
    },
  };
}
