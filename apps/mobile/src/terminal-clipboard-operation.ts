import {
  checkTerminalImageSize,
  ImagePasteFailure,
  terminalImageNotice,
} from "@sigo/terminals/client";
import type { TerminalImageType } from "@sigo/terminals/contract";
import { toByteArray } from "react-native-quick-base64";

import type { ChannelControl } from "./terminal-channel.ts";
import type { ClipboardContent } from "./terminal-system-paste.tsx";

/**
 * 把一张图片粘贴进终端（数据通道的 image 记录，ADR-0027 / ADR-0028）：需要时先接管，开始发送图片记录前调用
 * `onCommit`，之后的中断结果未知。返回路径是否写入；上传、格式、路径失败抛 `ImagePasteFailure`。
 */
export type TerminalImagePaste = (
  image: { type: TerminalImageType; data: Uint8Array },
  signal: AbortSignal,
  onCommit: () => void,
) => Promise<"written" | "unsent">;

export interface TerminalClipboardOperation {
  readonly signal: AbortSignal;
  cancel(): void;
  controlChanged(next: ChannelControl): void;
  complete(content: ClipboardContent): Promise<void>;
}

export function startTerminalClipboard({
  lifetime,
  control,
  paste,
  ready,
  ownsFeedback,
  report,
  onText,
}: {
  lifetime: AbortSignal;
  control: ChannelControl;
  /** 这条连接能粘贴图片时才有。 */
  paste: TerminalImagePaste | undefined;
  /** 此刻能不能开始粘贴（画面尺寸已知、没有进行中的接管或发送）。 */
  ready: () => boolean;
  ownsFeedback: () => boolean;
  report: (message: string) => void;
  onText: (text: string) => void;
}): TerminalClipboardOperation {
  const controller = new AbortController();
  const signal = AbortSignal.any([lifetime, controller.signal]);
  let committing = false;
  let completed = false;
  let unknownReported = false;
  const failures = {
    empty: "Nothing to paste from the clipboard.",
    unsupported: "Could not upload image. The image format is invalid or unsupported.",
    "too-large": "Could not upload image. A single image cannot exceed 8 MiB.",
    failed: "Could not read the clipboard. Please try again.",
  };

  function cancel() {
    controller.abort();
  }

  function reportUnknown() {
    if (unknownReported || !ownsFeedback()) return;
    unknownReported = true;
    report(terminalImageNotice.unknown);
  }

  function interrupted() {
    if (committing) reportUnknown();
  }

  return {
    signal,
    cancel,
    controlChanged(next) {
      // 本机自己的接管也会推进代次；只有输入权落到别处（别的设备接管、释放）才作废还没提交的粘贴。
      if (!committing && next.epoch !== control.epoch && next.owner !== "self") cancel();
    },
    async complete(content) {
      if (completed || signal.aborted) return;
      completed = true;
      if (content.kind === "text") {
        if (content.text) onText(content.text);
        return;
      }
      if (content.kind !== "image") {
        report(failures[content.kind]);
        return;
      }
      if (!paste) {
        report(terminalImageNotice.unavailable);
        return;
      }
      if (!ready()) {
        report(terminalImageNotice.changed);
        return;
      }
      signal.addEventListener("abort", interrupted, { once: true });
      try {
        const data = toByteArray(content.data);
        checkTerminalImageSize(data.length);
        const result = await paste({ type: content.type, data }, signal, () => {
          committing = true;
        });
        if (ownsFeedback()) report(result === "written" ? "" : terminalImageNotice.unsent);
      } catch (error) {
        const failure = error instanceof ImagePasteFailure;
        if (committing && !failure) reportUnknown();
        else if (!signal.aborted && ownsFeedback())
          report(failure ? error.message : terminalImageNotice.failed);
      } finally {
        signal.removeEventListener("abort", interrupted);
      }
    },
  };
}
