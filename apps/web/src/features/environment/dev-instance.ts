// `pnpm dev`（SIGO-161）的开发服务器经 `VITE_SIGO_DEV_*` 交来的信息：本机环境标记与实例名。
// 只在 Vite 开发服务器里有值；构建产物里 `import.meta.env.DEV` 为 false，整段折叠掉。

const env = import.meta.env;

/** 开发实例：worktree 名与分支。不是 `pnpm dev` 页面时为 undefined。 */
export const devInstance: { name: string; branch: string | undefined } | undefined =
  env.DEV && env.VITE_SIGO_DEV_INSTANCE
    ? { name: env.VITE_SIGO_DEV_INSTANCE, branch: env.VITE_SIGO_DEV_BRANCH }
    : undefined;

/**
 * 开发服务器代理的本机环境 id：SPA 壳由 Vite 渲染，不经 Companion 注入标记，
 * 根路由据此在 head 里写同样的 `<meta name="sigo-local-environment">`。
 */
export const devLocalEnvironment: string | undefined = env.DEV
  ? env.VITE_SIGO_DEV_LOCAL_ENVIRONMENT
  : undefined;
