import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

import type { EnvironmentClient } from "../environment/environment-api.ts";
import { useSpaceOrdering } from "./space-order.ts";

// SIGO-198 review：顺序写回失败后同一版本要退避重试，落点未知时本帧不写。

const posts = vi.hoisted(() => [] as { version: number; order: string[] }[]);

vi.mock("../environment/environment-api.ts", () => ({
  workbenchProof: async () => ({}),
}));

function client(failFirst: boolean) {
  let failed = false;
  return {
    target: { via: "local", environmentId: "env" },
    api: {
      post: (
        _path: string,
        { json }: { json: { version: number; intent: { order: string[] } } },
      ) => {
        posts.push({ version: json.version, order: json.intent.order });
        if (failFirst && !failed) {
          failed = true;
          throw new Error("offline");
        }
        return {
          json: async () => ({
            snapshot: {
              version: json.version + 1,
              value: {
                spaces: [
                  { id: "sp-b", name: "b", tabs: [] },
                  { id: "sp-a", name: "a", tabs: [] },
                ],
              },
            },
            obsolete: false,
          }),
        };
      },
    },
  } as unknown as EnvironmentClient;
}

const targets = [
  {
    coreId: "core-1",
    version: 1,
    current: ["sp-a", "sp-b"],
    order: ["sp-b", "sp-a"],
    complete: true,
  },
];

afterEach(() => {
  posts.length = 0;
});

function makeWrapper() {
  const query = new QueryClient();
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={query}>{children}</QueryClientProvider>;
  };
}

test("写回失败后同一版本会退避重试一次，成功后不再连续重发", async () => {
  const environment = client(true);
  const { unmount } = renderHook(() => useSpaceOrdering(environment, targets), {
    wrapper: makeWrapper(),
  });
  await waitFor(() => expect(posts).toHaveLength(2), { timeout: 5000 });
  expect(posts[0]).toEqual({ version: 1, order: ["sp-b", "sp-a"] });
  expect(posts[1]).toEqual({ version: 1, order: ["sp-b", "sp-a"] });
  // 成功后同一版本同一顺序不再重发。
  await new Promise((done) => setTimeout(done, 2500));
  expect(posts).toHaveLength(2);
  unmount();
});

test("落点未知（complete=false）时本帧不写，也不留下已试记录", async () => {
  const environment = client(false);
  const { unmount } = renderHook(
    () => useSpaceOrdering(environment, [{ ...targets[0]!, complete: false }]),
    { wrapper: makeWrapper() },
  );
  await new Promise((done) => setTimeout(done, 200));
  expect(posts).toHaveLength(0);
  unmount();
});
