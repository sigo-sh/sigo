import { redirect } from "@tanstack/react-router";

// 壳守卫（ADR-0011）：有些页面只属于没有原生壳（Host）的浏览器。桌面在设置弹窗的「账号与设备」里登录，
// 没有登录页；设备码确认也只在浏览器。桌面打开这些页面时转到本机工作台并打开「账号与设备」。
//
// | 页面                 | 有 Host（桌面）                                         | 没有 Host（浏览器） |
// | -------------------- | ------------------------------------------------------- | ------------------- |
// | `/login`、`/device`  | `/computers/<本机环境 id>?settings=account`             | 本页                |

/**
 * 在 `beforeLoad` 里调用：桌面打开浏览器专属页面时抛出 redirect（replace，不留历史记录），其余什么都不做。
 * 桌面缺本机环境 id 属于装配错误，交给路由错误态。
 */
export function enforceShell(context: {
  host?: unknown;
  local?: { environmentId?: string | undefined } | undefined;
}): void {
  if (!context.host) return;
  const environmentId = context.local?.environmentId;
  if (!environmentId) throw new Error("Missing local environment id.");
  throw redirect({
    to: "/computers/$environmentId",
    params: { environmentId },
    search: { settings: "account" },
    replace: true,
  });
}
