import { useState } from "react";

interface DeviceInfo {
  isMobile: boolean;
  isAndroid: boolean;
  isIOS: boolean;
  isH5: boolean;
}

function getInitialState(): DeviceInfo {
  const uA = navigator.userAgent.toLowerCase();
  const ipad = uA.match(/ipad/i) !== null;
  const iphone = uA.match(/iphone os/i) !== null;
  const midp = uA.match(/midp/i) !== null;
  const uc7 = uA.match(/rv:1.2.3.4/i) !== null;
  const uc = uA.match(/ucweb/i) !== null;
  const android = uA.match(/android/i) !== null;
  const windowsce = uA.match(/windows ce/i) !== null;
  const windowsmd = uA.match(/windows mobile/i) !== null;

  const isMobile = ipad || iphone || midp || uc7 || uc || android || windowsce || windowsmd;
  const isAndroid = uA.indexOf("android") > -1 || uA.indexOf("adr") > -1;
  const isIOS = !!uA.match(/\(i[^;]+;( u;)? cpu.+mac os x/);

  const query = new URLSearchParams(location.search);
  // isH5：URL ?h5 显式标记，或宿主注入的 webview 桥（appPrivy 全局）。
  // 通用包不依赖 apps/web 的 Window 全局增强，就地宽松读取宿主全局。
  const isH5 = !!(query.get("h5") || (window as Window & { appPrivy?: unknown }).appPrivy);

  return {
    isMobile,
    isAndroid,
    isIOS,
    isH5,
  };
}

/**
 * 获取设备信息的 Hook
 *
 * 注意：设备信息（包括 isH5）仅在组件首次挂载时计算一次，不会响应后续 URL 变化。
 */
export function useDevice(): DeviceInfo {
  const [deviceInfo] = useState<DeviceInfo>(getInitialState);

  return deviceInfo;
}
