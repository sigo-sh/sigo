// 构建期变量（`vite build` 时从环境读取，写进产物）。都可省略：同一份产物仍可用 `?service=` 对接任意服务。
interface ImportMetaEnv {
  /** 官方服务的 origin；设置后登录页显示「服务器 · 官方」并提供「切回官方」。 */
  readonly VITE_SIGO_OFFICIAL_SERVICE?: string;
  /** `pnpm dev` 开发服务器设置（SIGO-161）：实例名（worktree 名）、分支和本机环境 id；只在开发模式读。 */
  readonly VITE_SIGO_DEV_INSTANCE?: string;
  readonly VITE_SIGO_DEV_BRANCH?: string;
  readonly VITE_SIGO_DEV_LOCAL_ENVIRONMENT?: string;
  /** `pnpm build:test` 设为 "1"：测试构建才暴露的验收埋点（如 `window.sigoTerminalScreen.screenText`）。正式构建不设。 */
  readonly VITE_SIGO_TEST_HOOKS?: string;
}
