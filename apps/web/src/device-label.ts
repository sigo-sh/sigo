import type { DeviceLabel } from "@herdbeat/access/contract";

// 浏览器向环境自报的名称与类型：按 User-Agent 粗分「浏览器 · 系统」，只用于设备列表与「新设备已连接」里辨认。

function browserName(userAgent: string) {
  if (/Edg\//.test(userAgent)) return "Edge";
  if (/Firefox\/|FxiOS\//.test(userAgent)) return "Firefox";
  if (/Chrome\/|CriOS\//.test(userAgent)) return "Chrome";
  if (/Safari\//.test(userAgent)) return "Safari";
  return "浏览器";
}

function systemName(userAgent: string) {
  if (/iPhone|iPad|iPod/.test(userAgent)) return "iOS";
  if (/Android/.test(userAgent)) return "Android";
  if (/CrOS/.test(userAgent)) return "ChromeOS";
  if (/Mac OS X|Macintosh/.test(userAgent)) return "macOS";
  if (/Windows/.test(userAgent)) return "Windows";
  if (/Linux/.test(userAgent)) return "Linux";
  return undefined;
}

export function browserDeviceLabel(userAgent: string = navigator.userAgent): DeviceLabel {
  const system = systemName(userAgent);
  const browser = browserName(userAgent);
  return { name: system ? `${browser} · ${system}` : browser, kind: "browser" };
}
