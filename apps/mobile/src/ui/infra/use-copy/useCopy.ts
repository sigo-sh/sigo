// 复制到剪贴板的统一原语：写剪贴板 + 限时「已复制」态。
// 不接触觉：复制不在 `platform/haptics` 白名单内（feel-layer-FINDINGS §四，普通按钮不震）。
// 已复制态按值记——同屏多个复制点（多链充值地址等）互不串；同值再点会重新计时。
// 反馈即时（乐观）：写入失败才回滚已复制态并报错，iOS / Android 上这条路几乎走不到。
import { useEffect, useState } from "react";
import { useLingui } from "@lingui/react/macro";
import * as Clipboard from "expo-clipboard";

import { notify } from "../../../platform/feedback/feedback";

const COPIED_FLASH_MS = 1400;

interface CopiedFlash {
  readonly value: string;
  /** 同值连点时让 effect 依赖变化，计时器重启。 */
  readonly seq: number;
}

export function useCopy(): {
  readonly copy: (value: string) => void;
  readonly isCopied: (value: string) => boolean;
} {
  const { t } = useLingui();
  const [flash, setFlash] = useState<CopiedFlash | null>(null);

  // 「已复制」是限时态：计时器是外部系统，随卸载 / 再次复制清理。
  useEffect(() => {
    if (flash === null) return;
    const timer = setTimeout(() => setFlash(null), COPIED_FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  const fail = () => {
    setFlash(null);
    notify(t`Couldn't copy`, "error", { whileSheetOpen: "show" });
  };

  return {
    copy: (value) => {
      setFlash((prev) => ({ value, seq: (prev?.seq ?? 0) + 1 }));
      Clipboard.setStringAsync(value).then((ok) => {
        if (!ok) fail();
      }, fail);
    },
    isCopied: (value) => flash?.value === value,
  };
}
