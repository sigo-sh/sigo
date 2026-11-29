// 工作台会话的权限（SIGO-187）：终端渲染器的字体栈要读本机字体文件（`queryLocalFonts`，ADR-0018「Rust 字体栈」），
// 所以放行 `local-fonts`，且只对工作台自己的页面；其余权限一律拒绝。

const GRANTED = new Set(["local-fonts"]);

/** 某来源（页面地址或 origin）请求或查询的权限是否放行。 */
export function grantsWorkbenchPermission(
  permission: string,
  origin: string,
  isWorkbench: (url: string) => boolean,
): boolean {
  return GRANTED.has(permission) && isWorkbench(origin);
}
