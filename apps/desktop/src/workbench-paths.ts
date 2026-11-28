// 桌面工作台协议（`sigo-local://workbench/`）的路径分流（ADR-0011）：`/api/` 是唯一的非页面前缀，
// 其余 GET 交给静态托管。纯函数，单测覆盖。

/**
 * 路径是否落在保留的 `/api/` 前缀下：按解码后的第一个非空段判断，`/%61pi/…`、`//api/…` 这类写法也算，
 * 不会被当成页面路径拿到 SPA 壳。首段解码失败的路径不是接口，交给静态托管拒绝。
 */
export function isApiPath(pathname: string) {
  const first = pathname.split("/").find(Boolean) ?? "";
  try {
    return decodeURIComponent(first).toLowerCase() === "api";
  } catch {
    return false;
  }
}
