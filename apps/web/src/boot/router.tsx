// 必须第一个执行：zod 4 首次 parse 前关掉 JIT 探针（强制 CSP 下它每页产一条违规报告，SIGLA-1397）。
import "./zodJitless";

import { createRouter as createTanStackRouter } from "@tanstack/react-router";

import { routeTree } from "../routeTree.gen";

export function getRouter() {
  return createTanStackRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
