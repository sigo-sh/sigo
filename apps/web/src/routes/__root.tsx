import { QueryClientProvider } from "@tanstack/react-query";
import { createRootRouteWithContext, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { RouterContext } from "../router.tsx";
import { MotionProvider } from "../ui/motion/index.ts";

import stylesUrl from "../styles.css?url";

export const Route = createRootRouteWithContext<RouterContext>()({
  head: () => ({
    meta: [
      { charSet: "UTF-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1.0" },
      { title: "Sigo" },
    ],
    links: [{ rel: "stylesheet", href: stylesUrl }],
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

function RootLayout() {
  const { queryClient } = Route.useRouteContext();
  return (
    <QueryClientProvider client={queryClient}>
      <MotionProvider>
        <Outlet />
      </MotionProvider>
    </QueryClientProvider>
  );
}
