import { readRelayOrigin } from "@sigo/relay/contract";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  ClientOnly,
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  retainSearchParams,
  Scripts,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { z } from "zod";

import { DevHud } from "../features/dev-hud/dev-hud.tsx";
import { devInstance, devLocalEnvironment } from "../features/environment/dev-instance.ts";
import { settingsParamSchema } from "../features/settings/settings-links.ts";
import type { RouterContext } from "../router.tsx";
import { MotionProvider } from "../ui/motion/index.ts";
import { Toaster } from "../ui/sonner.tsx";

import stylesUrl from "../styles.css?url";

/**
 * 根路由的 search：`settings` 打开设置弹窗；`service` 指向用户选的 Sigo 服务（账号 + 中继），只接受 https origin（本机开发放行
 * http://127.0.0.1）。非法值丢掉，回落到官方服务（`selectedService`）；没有官方服务时页面提示从服务链接进入，不白屏。
 */
const rootSearchSchema = z.object({
  service: z
    .string()
    .refine((value) => readRelayOrigin(value) !== undefined)
    .optional()
    .catch(undefined),
  /** 叠在当前页面上的设置弹窗分区（见 features/settings/settings-links.ts）；不随跳转保留。 */
  settings: settingsParamSchema,
});

export const Route = createRootRouteWithContext<RouterContext>()({
  validateSearch: rootSearchSchema,
  // 应用内所有链接和跳转都带上当前的 `service`，自建服务下不会被切回官方服务。
  search: { middlewares: [retainSearchParams(["service"])] },
  head: () => ({
    meta: [
      { charSet: "UTF-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1.0" },
      // `pnpm dev`：标题带实例名，多个 worktree 的标签页一眼分清；本机环境标记由开发服务器提供。
      { title: devInstance ? `Sigo · ${devInstance.name}` : "Sigo" },
      ...(devLocalEnvironment
        ? [{ name: "sigo-local-environment", content: devLocalEnvironment }]
        : []),
    ],
    links: [
      { rel: "stylesheet", href: stylesUrl },
      // 标识小尺寸版（SIGO-275，pnpm brand:generate 导出）：SVG 跟随深浅色，PNG 是不认 SVG 的退路。
      { rel: "icon", href: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { rel: "icon", href: "/favicon-16.png", sizes: "16x16", type: "image/png" },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
    ],
  }),
  shellComponent: RootDocument,
  component: RootLayout,
});

/** SPA 壳文档：构建期预渲染成产物根目录的 `index.html`。 */
function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* 首帧外观预置（见 public/appearance-boot.js 文件头）：同步脚本，在 bundle 之前执行。 */}
        <script src="/appearance-boot.js" />
        <HeadContent />
      </head>
      <body>
        {/* 样式按 `body > #root` 定位页面头部，保留这一层。 */}
        <div id="root">{children}</div>
        <Scripts />
      </body>
    </html>
  );
}

/**
 * 子路由只在水合之后渲染：预渲染的 SPA 壳里这里是空的，而水合要等 Start 的 hydrate 完成，期间路由可能已经在
 * 客户端加载完子路由，首帧会与壳对不上（React #418，SIGO-120 实测）。`ClientOnly` 让壳和客户端首帧都渲染空，
 * 水合完再挂子路由。
 */
function RootLayout() {
  const { queryClient } = Route.useRouteContext();
  return (
    <QueryClientProvider client={queryClient}>
      <MotionProvider>
        <ClientOnly>
          <Outlet />
          <DevHud />
          <Toaster containerAriaLabel="Notifications" />
        </ClientOnly>
      </MotionProvider>
    </QueryClientProvider>
  );
}
