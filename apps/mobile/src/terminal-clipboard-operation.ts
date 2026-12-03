import {
  ImagePasteFailure,
  terminalImageNotice,
  uploadTerminalImage,
  type TerminalImageUpload,
} from "@sigo/terminals/client";
import type { TerminalControlEvent, TerminalGrid } from "@sigo/terminals/contract";
import { toByteArray } from "react-native-quick-base64";

import type { ClipboardContent } from "./terminal-system-paste.tsx";

export interface TerminalClipboardOperation {
  readonly signal: AbortSignal;
  cancel(): void;
  controlChanged(next: TerminalControlEvent): void;
  complete(content: ClipboardContent): Promise<void>;
}

export function startTerminalClipboard({
  lifetime,
  control,
  open,
  prepare,
  ownsFeedback,
  report,
  onText,
}: {
  lifetime: AbortSignal;
  control: TerminalControlEvent;
  open: ((signal: AbortSignal) => Promise<TerminalImageUpload>) | undefined;
  prepare: () => { grid: TerminalGrid; bracketed: boolean } | undefined;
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
    empty: "剪贴板中没有可粘贴的内容。",
    unsupported: "未能上传图片。图片格式无效或不受支持。",
    "too-large": "未能上传图片。单张图片不能超过 8 MiB。",
    failed: "无法读取剪贴板，请重试。",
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
      if (
        !committing &&
        (next.generation !== control.generation || next.streamId !== control.streamId)
      )
        cancel();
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
      if (!control.imagePaste || !open) {
        report(terminalImageNotice.unavailable);
        return;
      }
      if (!prepare()) {
        report(terminalImageNotice.changed);
        return;
      }
      signal.addEventListener("abort", interrupted, { once: true });
      try {
        const bytes = toByteArray(content.data);
        const result = await uploadTerminalImage(
          () => open(signal),
          {
            streamId: control.streamId,
            generation: control.generation,
            visibilityRevision: control.visibilityRevision ?? 0,
          },
          {
            size: bytes.length,
            type: content.type,
            readChunk: (start, end) => bytes.subarray(start, end),
          },
          prepare,
          signal,
          () => {
            committing = true;
          },
        );
        if (result === "unknown") reportUnknown();
        else if (ownsFeedback()) report(result === "written" ? "" : terminalImageNotice.unsent);
      } catch (error) {
        if (!signal.aborted && ownsFeedback())
          report(error instanceof ImagePasteFailure ? error.message : terminalImageNotice.failed);
      } finally {
        signal.removeEventListener("abort", interrupted);
      }
    },
  };
}
