// 设备像素比跟踪：画布像素尺寸按 DPR 定，跨屏或缩放时要重定。

/**
 * 跟踪 devicePixelRatio：窗口拖到另一块 DPR 不同的屏幕、或浏览器缩放时，`(resolution: Ndppx)` 媒体查询
 * 不再匹配，回调一次并换成新 DPR 的查询。返回停止跟踪的函数。
 */
export function watchDevicePixelRatio(onChange: (dpr: number) => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  let query: MediaQueryList | undefined;
  const listen = () => {
    query?.removeEventListener("change", changed);
    query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    query.addEventListener("change", changed);
  };
  function changed() {
    listen();
    onChange(window.devicePixelRatio || 1);
  }
  listen();
  return () => query?.removeEventListener("change", changed);
}
