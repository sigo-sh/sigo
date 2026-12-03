import { join } from "node:path";

import { createServer, type Plugin, type ViteDevServer } from "vite";

import { readWorkspacePackages, repositoryRoot, workspaceSource } from "./workspace-sources.ts";

// 开发入口的 Vite：沿用 `apps/web/vite.config.ts`，再加三件事——
// `@sigo/*` 解析到工作区源码（改 contexts 也热更新）、`/api` 代理到本实例的 Companion、
// 经 `VITE_SIGO_DEV_*` 把本机环境标记和实例名交给页面（`apps/web/src/features/environment/dev-instance.ts`）。

/** `@sigo/*` 解析到源码，与 Companion 子进程的 source-hooks.ts 同一张映射。 */
function workspaceSources(): Plugin {
  const packages = readWorkspacePackages();
  return {
    name: "sigo:dev-workspace-sources",
    enforce: "pre",
    resolveId(source) {
      return workspaceSource(packages, source);
    },
  };
}

// 跨源隔离（ADR-0028）：本地终端引擎与渲染器共享屏幕 SharedArrayBuffer，与 Companion 的本机页面同一组头。
const CROSS_ORIGIN_ISOLATION = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
} as const;

/**
 * 每个回复都带跨源隔离头：`server.headers` 只作用于静态文件与模块，Vite 8 的 SPA HTML 回退（`/`、深链接）
 * 不带，页面就不是 crossOriginIsolated（SIGO-298）。中间件排在 Vite 自己的之前。
 */
function crossOriginIsolation(): Plugin {
  return {
    name: "sigo:dev-cross-origin-isolation",
    configureServer(server) {
      server.middlewares.use((_request, response, next) => {
        for (const [name, value] of Object.entries(CROSS_ORIGIN_ISOLATION))
          response.setHeader(name, value);
        next();
      });
    },
  };
}

export interface ViteDevOptions {
  port: number;
  companionOrigin: string;
  environmentId: string;
  /** 实例名：页面标题与状态栏显示。 */
  instance: string;
  branch: string;
}

export async function startViteDev(options: ViteDevOptions): Promise<ViteDevServer> {
  // Vite 把 process.env 里 VITE_ 开头的变量交给页面；只在开发服务器里读（见 dev-instance.ts）。
  process.env["VITE_SIGO_DEV_INSTANCE"] = options.instance;
  process.env["VITE_SIGO_DEV_BRANCH"] = options.branch;
  process.env["VITE_SIGO_DEV_LOCAL_ENVIRONMENT"] = options.environmentId;
  const web = join(repositoryRoot, "apps/web");
  const server = await createServer({
    configFile: join(web, "vite.config.ts"),
    root: web,
    clearScreen: false,
    plugins: [workspaceSources(), crossOriginIsolation()],
    server: {
      host: "127.0.0.1",
      port: options.port,
      strictPort: true,
      // HMR WebSocket 固定连 Vite 自己：桌面窗口的页面在 `sigo-local://workbench/`，
      // 默认按页面地址推算会连到不存在的主机（SIGO-168）。浏览器打开时结果一样。
      hmr: { protocol: "ws", host: "127.0.0.1", clientPort: options.port },
      headers: CROSS_ORIGIN_ISOLATION,
      proxy: {
        // changeOrigin：Host 改成 Companion 自己的地址，否则过不了 loopback 的 Host 检查。
        // Origin 保持页面地址，由 Companion 的 pageOrigins 放行。
        "/api": {
          target: options.companionOrigin,
          changeOrigin: true,
          // 终端数据通道 `/api/terminal/records` 是 WebSocket（SIGO-284），升级请求也转给 Companion。
          ws: true,
          // Companion 重启时上游连接被掐断，代理默认不把这件事传给浏览器，终端流就一直挂着、不重连。
          // 上游回复没正常结束就关了时，同样掐断给浏览器的回复，页面按断线处理并重连。
          configure(proxy) {
            proxy.on("proxyRes", (upstream, _request, response) => {
              upstream.once("close", () => {
                if (!upstream.complete && !response.writableEnded) response.destroy();
              });
            });
          },
        },
      },
    },
  });
  await server.listen();
  return server;
}
