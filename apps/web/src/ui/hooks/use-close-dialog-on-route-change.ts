import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";

/**
 * 路由切换完成时关闭弹窗：订阅 router 的 `onResolved`，前进、后退和链接跳转都走这条路，不接触 `history`。
 * 弹窗开着才订阅；没有 router 的上下文（组件库单测）里什么也不做。
 */
export function useCloseDialogOnRouteChange(isOpen: boolean, onClose: (value: boolean) => void) {
  const router = useRouter({ warn: false });
  const close = useEffectEvent(() => onClose(false));
  useEffect(() => {
    if (!isOpen || !router) return;
    return router.subscribe("onResolved", ({ pathChanged, hrefChanged }) => {
      if (pathChanged || hrefChanged) close();
    });
  }, [isOpen, router]);
}
