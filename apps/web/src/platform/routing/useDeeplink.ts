import { useEffect, useRef } from "react";
import { useLocation } from "@tanstack/react-router";

import { getDeeplinkUrl, tryOpenApp } from "@/platform/routing/deeplink";

import { useDevice } from "../device/useDevice";

// Universal Links 生效的等待时间，超过后才走 custom scheme 兜底
const UNIVERSAL_LINK_TIMEOUT = 1500;

/**
 * 在移动端普通浏览器中，自动尝试通过 siglaio:// custom scheme 打开 App
 *
 * iOS：依赖 Universal Links 在 OS 层直接拉起 App，不做 JS 层自动跳转
 * Android：等待 1.5s 后，如果页面仍可见（App Links 未生效），再尝试 custom scheme 兜底
 */
export function useDeeplink() {
  const { isMobile, isIOS, isH5 } = useDevice();
  const location = useLocation();
  const attemptedRef = useRef<string>("");

  useEffect(() => {
    // iOS 依赖 Universal Links，不需要 JS 自动跳转
    if (!isMobile || isH5 || isIOS) return;

    // TanStack location.search 是对象；用 searchStr 取原始 query 串
    const deeplinkUrl = getDeeplinkUrl(location.pathname, location.searchStr);
    if (!deeplinkUrl) return;

    // 同一路径只尝试一次
    if (attemptedRef.current === deeplinkUrl) return;
    attemptedRef.current = deeplinkUrl;

    const timer = setTimeout(() => {
      if (document.hidden) return;
      tryOpenApp(deeplinkUrl);
    }, UNIVERSAL_LINK_TIMEOUT);

    return () => clearTimeout(timer);
  }, [isMobile, isIOS, isH5, location.pathname, location.searchStr]);
}
