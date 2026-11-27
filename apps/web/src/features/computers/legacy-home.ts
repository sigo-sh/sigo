// 路由迁移的 expand 阶段：桌面工作台和旧的 `?service=…&remote=<环境 id>` 环境页仍挂在 `/`，由 SigoApp 按查询串分发。
// SIGO-123 把它们迁到 /computers/$environmentId 后删除本文件。

/** 桌面壳，或带合法服务和环境 id 的旧环境页地址：`/` 的账号守卫和 loader 都跳过。 */
export function isLegacyHome(
  shell: "desktop" | "browser",
  search: { service?: string | undefined; remote?: string | undefined },
): boolean {
  return shell === "desktop" || Boolean(search.remote && search.service);
}
