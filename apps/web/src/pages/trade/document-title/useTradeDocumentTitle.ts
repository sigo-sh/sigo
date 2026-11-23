import { useEffect, useRef } from "react";

import { buildLiveTradeTitle } from "./tradeSeo";

interface UseTradeDocumentTitleOptions {
  readonly fallbackTitle: string;
  readonly formattedPrice: string | undefined;
  readonly marketLabel: string;
}

/** 将当前交易行情同步到浏览器 tab；路由 SEO 元数据仍由 TanStack Router 管理。 */
export function useTradeDocumentTitle({
  fallbackTitle,
  formattedPrice,
  marketLabel,
}: UseTradeDocumentTitleOptions): void {
  const title =
    formattedPrice === undefined ? fallbackTitle : buildLiveTradeTitle(formattedPrice, marketLabel);
  const appliedTitleRef = useRef(title);
  const fallbackTitleRef = useRef(fallbackTitle);

  useEffect(() => {
    appliedTitleRef.current = title;
    fallbackTitleRef.current = fallbackTitle;
    if (document.title !== title) document.title = title;
  }, [fallbackTitle, title]);

  useEffect(() => {
    return () => {
      // 路由已经写入新页面标题时不回盖；独立卸载时恢复当前交易对的静态标题。
      if (document.title === appliedTitleRef.current) {
        document.title = fallbackTitleRef.current;
      }
    };
  }, []);
}
