// CSV 导出的屏侧编排（SIGLA-1057）：构建 → 写文件 → 分享（`shareCsvFile`）+ 结果映 toast。
//
// 同 `useShareCardExport` 的两件事：① 重入守卫靠 ref（disabled 下一帧才生效，挡不住同帧连点）；
// ② 结果判别式映文案，`shared`（含用户关掉面板）不出反馈——系统面板自己就是反馈。
// CSV 内容在点击那一刻才构建（`build` 惰性），不在每次渲染里序列化全量历史。
import { useRef, useState } from "react";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { notify, type NotifyToast } from "../feedback/feedback";
import { shareCsvFile, type CsvExportOutcome } from "./shareCsvFile";

export interface CsvExportRequest {
  /** 惰性构建：拿屏上当下的行（同 web 按钮 onClick 时取值）。 */
  readonly build: () => string;
  /** 来自 context 包根的 `*_CSV_FILE_NAME`，与 web 下载名一致。 */
  readonly fileName: string;
}

export interface CsvExport {
  /** 写文件 / 面板展示中：按钮据此置灰（守卫本身靠 ref）。 */
  readonly isBusy: boolean;
  /** 属性形态：调用方可直接传引用，不打 unbound-method。 */
  readonly exportCsv: (request: CsvExportRequest) => void;
}

/** 结果 → 文案；null = 刻意不出反馈。 */
function csvExportFeedbackMessage(i18n: I18n, outcome: CsvExportOutcome): string | null {
  switch (outcome.kind) {
    case "shared":
      return null;
    case "unavailable":
      return i18n._(msg`Sharing isn't available on this device`);
    case "writeFailed":
      return i18n._(msg`The CSV file couldn't be created. Please try again.`);
    case "shareFailed":
      return i18n._(msg`The CSV file couldn't be shared. Please try again.`);
  }
}

// 抽出组件体外：React Compiler 不支持组件体内的 async + try/finally，内联会让整个 hook bail。
async function runCsvExport(
  guard: { current: boolean },
  setBusy: (busy: boolean) => void,
  i18n: I18n,
  notify: NotifyToast,
  request: CsvExportRequest,
): Promise<void> {
  if (guard.current) return;
  guard.current = true;
  setBusy(true);
  try {
    let content: string | null;
    try {
      content = request.build();
    } catch {
      // 构建是纯函数，抛了也按「文件生成失败」反馈，不让点击静默失效。
      content = null;
    }
    const outcome: CsvExportOutcome =
      content === null ? { kind: "writeFailed" } : await shareCsvFile(content, request.fileName);
    const message = csvExportFeedbackMessage(i18n, outcome);
    if (message !== null) notify(message, "error");
  } finally {
    guard.current = false;
    setBusy(false);
  }
}

export function useCsvExport(): CsvExport {
  const { i18n } = useLingui();
  const busyRef = useRef(false);
  const [isBusy, setIsBusy] = useState(false);

  return {
    isBusy,
    exportCsv: (request) => {
      void runCsvExport(busyRef, setIsBusy, i18n, notify, request);
    },
  };
}
