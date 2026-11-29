import * as Clipboard from "expo-clipboard";
// 复制到剪贴板：写剪贴板 + 限时「已复制」态 + 失败态。
// 已复制态按值记——同屏多个复制点互不串；同值再点会重新计时。
import { useEffect, useState } from "react";

const COPIED_FLASH_MS = 1400;

interface CopiedFlash {
  readonly value: string;
  /** 同值连点时让 effect 依赖变化，计时器重启。 */
  readonly seq: number;
}

export interface CopyApi {
  readonly copy: (value: string) => void;
  readonly isCopied: (value: string) => boolean;
  /** 最近一次写入失败的值；成功后清空。 */
  readonly error: string | null;
}

export function useCopy(): CopyApi {
  const [flash, setFlash] = useState<CopiedFlash | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (flash === null) return;
    const timer = setTimeout(() => setFlash(null), COPIED_FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  function fail(value: string) {
    setFlash(null);
    setError(value);
  }

  return {
    copy: (value) => {
      setError(null);
      Clipboard.setStringAsync(value).then(
        (ok) => {
          if (ok) setFlash((prev) => ({ value, seq: (prev?.seq ?? 0) + 1 }));
          else fail(value);
        },
        () => fail(value),
      );
    },
    isCopied: (value) => flash?.value === value,
    error,
  };
}
