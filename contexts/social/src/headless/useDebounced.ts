// 输入防抖（群目录搜索 / 群设置成员搜索共用，SIGLA-2334 抽出）：值停止变化 `delayMs` 后才落定。
import { useEffect, useState } from "react";

export function useDebounced(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  // 订阅外部计时器：值变了重新计时，卸载 / 再变时取消上一个。
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
