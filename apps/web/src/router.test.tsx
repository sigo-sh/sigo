import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { createAppRouter } from "./router.tsx";

// 路由工厂骨架：注入假的 router context，用 memory history 导航，不起浏览器。
// SIGO-118 后续子票在这里补 search 校验、认证守卫和壳守卫的用例。

function renderAt(path: string) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createAppRouter({ shell: "browser", queryClient: new QueryClient() }, history);
  render(<RouterProvider router={router} />);
  return router;
}

describe("路由工厂", () => {
  test("浏览器壳打开 / 渲染应用；没带服务参数时提示从服务链接进入", async () => {
    const router = renderAt("/");
    expect(await screen.findByRole("heading", { name: "打开 Sigo" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/");
  });
});
