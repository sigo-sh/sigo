/** 首页导航只接收内部标签地址；系统 URL 由应用外壳的扫码、推送和终端深链流程处理。 */
export function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): string | null {
  return initial && (path === "/" || path === "/spaces") ? path : null;
}
