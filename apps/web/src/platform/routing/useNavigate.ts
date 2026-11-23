import { useCallback } from "react";
import { useNavigate as useTSNavigate } from "@tanstack/react-router";

import { useLocalizedPath } from "./useLocalizedPath";

interface NavOptions {
  replace?: boolean;
}

/**
 * 带 locale 前缀的导航（包装 TanStack useNavigate）。
 * - number → history.go(n)（后退/前进）
 * - string → 自动补 locale 前缀后 navigate；`?a=b` 查询串拆成 search 对象交给路由（路由 `to` 不收查询串）
 */
export const useNavigate = () => {
  const navigate = useTSNavigate();
  const localize = useLocalizedPath();

  return useCallback(
    (to: string | number, options?: NavOptions) => {
      if (typeof to === "number") {
        if (typeof window !== "undefined") window.history.go(to);
        return;
      }
      // to 为已解析的完整路径串（非 typesafe），运行时按路径匹配
      // navigate 返回 Promise，此处 fire-and-forget（路由跳转无需等待），显式 void
      const [path = "", query] = to.split("?");
      const search =
        query === undefined ? undefined : Object.fromEntries(new URLSearchParams(query));
      void navigate({
        to: localize(path) as never,
        ...(search === undefined ? {} : { search: search as never }),
        ...(options?.replace ? { replace: true } : {}),
      });
    },
    [navigate, localize],
  );
};
