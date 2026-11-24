import { useEffect, useRef } from "react";

interface UseCloseDialogOnRouteChangeOptions {
  closeOnPopstate?: boolean;
  closeOnPushState?: boolean;
  closeOnHashChange?: boolean;
}

type RouteChangeListener = () => void;

const routeChangeListeners = new Set<RouteChangeListener>();
let originalPushState: History["pushState"] | null = null;
let originalReplaceState: History["replaceState"] | null = null;

function notifyHistoryRouteChange(): void {
  routeChangeListeners.forEach((listener) => listener());
}

function ensureHistoryPatch(): void {
  if (typeof window === "undefined") {
    return;
  }

  if (originalPushState) {
    return;
  }

  const browserHistory = window.history;
  // bind 保留原始实现，同时避免裸方法引用丢失 this。
  originalPushState = browserHistory.pushState.bind(browserHistory);
  originalReplaceState = browserHistory.replaceState.bind(browserHistory);

  browserHistory.pushState = function (...args: Parameters<History["pushState"]>) {
    if (originalPushState) {
      originalPushState.apply(browserHistory, args);
    }
    notifyHistoryRouteChange();
  };

  browserHistory.replaceState = function (...args: Parameters<History["replaceState"]>) {
    if (originalReplaceState) {
      originalReplaceState.apply(browserHistory, args);
    }
    notifyHistoryRouteChange();
  };
}

function restoreHistoryPatch(): void {
  if (typeof window === "undefined") {
    return;
  }

  if (routeChangeListeners.size > 0) {
    return;
  }

  if (originalPushState) {
    window.history.pushState = originalPushState;
    originalPushState = null;
  }

  if (originalReplaceState) {
    window.history.replaceState = originalReplaceState;
    originalReplaceState = null;
  }
}

function addHistoryRouteChangeListener(listener: RouteChangeListener): () => void {
  routeChangeListeners.add(listener);
  ensureHistoryPatch();

  return () => {
    routeChangeListeners.delete(listener);
    restoreHistoryPatch();
  };
}

/**
 * 路由变化时自动关闭弹窗。
 *
 * `closeOnRouteChange` 只影响是否订阅；调用点用弹窗 open 状态控制。
 */
export function useCloseDialogOnRouteChange(
  isOpen: boolean,
  onClose: (value: boolean) => void,
  options: UseCloseDialogOnRouteChangeOptions = {},
) {
  const { closeOnPopstate = true, closeOnPushState = true, closeOnHashChange = true } = options;

  const isOpenRef = useRef(isOpen);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    isOpenRef.current = isOpen;
    onCloseRef.current = onClose;
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    if (typeof window === "undefined") return;

    const handleRouteChange = () => {
      if (isOpenRef.current) {
        onCloseRef.current(false);
      }
    };

    const cleanups: (() => void)[] = [];

    if (closeOnPopstate) {
      window.addEventListener("popstate", handleRouteChange);
      cleanups.push(() => window.removeEventListener("popstate", handleRouteChange));
    }

    if (closeOnPushState) {
      cleanups.push(addHistoryRouteChangeListener(handleRouteChange));
    }

    if (closeOnHashChange) {
      window.addEventListener("hashchange", handleRouteChange);
      cleanups.push(() => window.removeEventListener("hashchange", handleRouteChange));
    }

    return () => {
      cleanups.forEach((cleanup) => cleanup());
    };
  }, [isOpen, closeOnPopstate, closeOnPushState, closeOnHashChange]);
}
