import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

import type { EnvironmentClient } from "../environment/environment-api.ts";
import { useLayout } from "./layout-api.ts";

// 布局查询（SIGO-97 B6）：新建终端弹窗没有落点时 coreId 为空，不能拿空 coreId 去请求环境。

const requests = vi.hoisted(() => [] as { coreId: unknown }[]);

vi.mock("../environment/environment-api.ts", () => ({
  workbenchProof: async () => ({}),
}));

/** 假的电脑接口：只记下请求里的 coreId。 */
const computer = {
  target: { shell: "desktop", environmentId: "env" },
  api: {
    post: (_path: string, { json }: { json: { coreId: unknown } }) => {
      requests.push({ coreId: json.coreId });
      return { json: async () => ({ version: 1, value: { spaces: [] } }) };
    },
  },
} as unknown as EnvironmentClient;

afterEach(() => {
  requests.length = 0;
});

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient();
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

test("有 core 时读布局", async () => {
  const { result } = renderHook(() => useLayout(computer, "core-1"), { wrapper });
  await waitFor(() => expect(result.current.layout.data?.version).toBe(1));
  expect(requests).toEqual([{ coreId: "core-1" }]);
});

test("没有 core 或电脑时不请求", async () => {
  const empty = renderHook(() => useLayout(computer, ""), { wrapper });
  const noComputer = renderHook(() => useLayout(undefined, "core-1"), { wrapper });
  // 对照组：同一时间里有 core 的查询已经发出请求，空 coreId 的那两个仍然一次都没有。
  const control = renderHook(() => useLayout(computer, "core-2"), { wrapper });
  await waitFor(() => expect(control.result.current.layout.data?.version).toBe(1));
  expect(requests).toEqual([{ coreId: "core-2" }]);
  expect(empty.result.current.layout.fetchStatus).toBe("idle");
  expect(noComputer.result.current.layout.fetchStatus).toBe("idle");
});
