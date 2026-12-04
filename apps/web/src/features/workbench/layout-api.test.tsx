import type { LayoutIntent } from "@sigo/layout/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import ky from "ky";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

import type { EnvironmentClient } from "../environment/environment-api.ts";
import {
  layoutQuery,
  EndTargetChanged,
  LayoutPreviewChanged,
  LayoutWriteOutcomeUnknown,
  LayoutWriteUnsent,
  mergeLayoutView,
  parseLayoutView,
  useLayout,
  useLayoutLive,
  useLayoutLiveBatch,
  useLayoutPushAvailable,
} from "./layout-api.ts";

// 布局查询（SIGO-97 B6）：新建终端弹窗没有落点时 coreId 为空，不能拿空 coreId 去请求环境。

const requests = vi.hoisted(() => [] as { coreId: unknown }[]);

vi.mock("../environment/environment-api.ts", () => ({
  workbenchProof: async () => ({}),
}));

/** 假的电脑接口：只记下请求里的 coreId。 */
const computer = {
  target: { via: "local", environmentId: "env" },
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

test.each([
  {
    name: "确认结束 A 遇布局冲突且同一窗格换成 B",
    submission: {
      intent: {
        kind: "close-pane",
        spaceId: "sp-a",
        tabId: "tb-a",
        paneId: "pane-a",
        disposition: "end",
      },
    },
    issue: EndTargetChanged,
  },
  {
    name: "确认调整草稿遇布局版本冲突",
    submission: {
      preview: true,
      intent: { kind: "move-tab", spaceId: "sp-a", tabId: "tb-a", index: 1 },
    },
    issue: LayoutPreviewChanged,
  },
] satisfies {
  name: string;
  submission: { intent: LayoutIntent; preview?: true };
  issue: new () => Error;
}[])("$name：只发送一次，更新布局并要求重新确认", async ({ submission, issue }) => {
  const snapshot = (version: number, terminal: string) => ({
    version,
    value: {
      spaces: [
        {
          id: "sp-a",
          tabs: [
            {
              id: "tb-a",
              root: {
                id: "pane-a",
                type: "block",
                content: { terminal },
              },
            },
          ],
        },
      ],
    },
  });
  let current = snapshot(1, "t1");
  const edits: unknown[] = [];
  const target = {
    target: { via: "local", environmentId: "env-conflict" },
    api: {
      post: (path: string, options: { json: unknown }) => {
        if (path !== "/api/layout/edit") return { json: async () => current };
        edits.push(options.json);
        current = snapshot(2, "t2");
        return ky.post("http://localhost/conflict", {
          retry: 0,
          fetch: async () =>
            new Response(JSON.stringify(current), {
              status: 409,
              headers: { "Content-Type": "application/json" },
            }),
        });
      },
    },
  } as unknown as EnvironmentClient;
  const { result } = renderHook(() => useLayout(target, "core-1"), { wrapper });
  await waitFor(() => expect(result.current.layout.data?.version).toBe(1));
  let error: unknown;
  await act(async () => {
    try {
      await result.current.edit.mutateAsync({
        version: 1,
        ...submission,
      });
    } catch (caught) {
      error = caught;
    }
  });
  expect(error).toBeInstanceOf(issue);
  expect(edits).toHaveLength(1);
  await waitFor(() => expect(result.current.layout.data).toMatchObject(snapshot(2, "t2")));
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

test("电脑离线或机器断线时布局查询不轮询，恢复后重新读（SIGO-195 review A5）", async () => {
  const query = renderHook(
    ({ enabled }: { enabled: boolean }) => useLayout(computer, "core-1", enabled),
    {
      wrapper,
      initialProps: { enabled: false },
    },
  );
  await new Promise((done) => setTimeout(done, 50));
  expect(requests).toHaveLength(0);
  expect(query.result.current.layout.fetchStatus).toBe("idle");
  // 恢复在线（enabled 变 true）后同一个查询立刻开始读。
  query.rerender({ enabled: true });
  await waitFor(() => expect(query.result.current.layout.data?.version).toBe(1));
  expect(requests).toEqual([{ coreId: "core-1" }]);
});

test("推送路由 404/501 时直接退回轮询，不再反复重连（SIGO-195 review C5）", async () => {
  vi.useFakeTimers();
  try {
    const calls: number[] = [];
    const unavailable = {
      target: { via: "local", environmentId: "env-old" },
      api: {
        post: async () => {
          calls.push(Date.now());
          return new Response(null, { status: 501 });
        },
      },
    } as unknown as EnvironmentClient;
    const { unmount } = renderHook(() => useLayoutLive(unavailable, "core-1"), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(calls).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(calls).toHaveLength(1);
    unmount();
  } finally {
    vi.useRealTimers();
  }
});

test("旧版 Companion 的仓库投影解析失败只丢那一项，布局读取不整体失败（SIGO-198 review J1）", () => {
  const oldProjection = {
    branch: "main",
    head: null,
    behind: 2,
    worktrees: [{ path: "/repo/sigo", branch: "main", head: "1111111" }],
  };
  const projection = {
    commonDir: "/repo/sigo/.git",
    ...oldProjection,
    checkout: { path: "/repo/sigo", branch: "main", head: null, behind: 2, linked: false },
  };
  const view = parseLayoutView({
    version: 4,
    value: {
      spaces: [
        { id: "sp-old", name: "旧环境", tabs: [] },
        { id: "sp-new", name: "新环境", tabs: [] },
      ],
    },
    repositories: { "sp-old": oldProjection, "sp-new": projection },
    pendingRepositories: ["sp-old"],
  });
  // 布局本身照常可用（侧栏、改名、关窗格都依赖它），旧形状的投影只让那一行没有分支。
  expect(view.value?.spaces.map(({ name }) => name)).toEqual(["旧环境", "新环境"]);
  expect(view.version).toBe(4);
  expect(view.repositories?.["sp-old"]).toBeUndefined();
  expect(view.repositories?.["sp-new"]).toMatchObject({ commonDir: "/repo/sigo/.git" });
  expect(view.pendingRepositories).toEqual(["sp-old"]);
  // 缺 repositories 的老环境也能解析。
  expect(parseLayoutView({ version: 1, value: { spaces: [] } }).repositories).toBeUndefined();
});

test("落点和主目录逐条校验，坏项只丢自己（SIGO-195）", () => {
  const view = parseLayoutView({
    version: 4,
    value: { spaces: [] },
    places: { "sp-a": "/repo/a", "sp-b": 42 },
    home: "/Users/developer",
  });
  expect(view.places).toEqual({ "sp-a": "/repo/a" });
  expect(view.home).toBe("/Users/developer");
  expect(parseLayoutView({ version: 1, value: { spaces: [] } }).places).toBeUndefined();
});

test("完整读取和推送替换落点，写入回执沿用上一份", () => {
  const current = {
    version: 3,
    value: { spaces: [{ id: "sp-a", name: "", tabs: [] }] },
    places: { "sp-a": "/repo/a" },
    home: "/Users/developer",
  };
  // 推送带新落点：直接替换，Space 换目录后名称跟着变。
  const pushed = mergeLayoutView(current, {
    version: 4,
    value: current.value,
    places: { "sp-a": "/repo/b" },
    home: "/Users/developer",
  });
  expect(pushed.places).toEqual({ "sp-a": "/repo/b" });
  // 写入回执没有落点：沿用上一份，避免改名后短暂退回 folder。
  const receipt = mergeLayoutView(pushed, { version: 5, value: current.value });
  expect(receipt.places).toEqual({ "sp-a": "/repo/b" });
  expect(receipt.home).toBe("/Users/developer");
});

test("完整读取把待定落点归一为空，推送快照沿用上一份（SIGO-198 review J6）", () => {
  const projection = {
    commonDir: "/repo/sigo/.git",
    branch: "main",
    head: null,
    behind: 0,
    worktrees: [{ path: "/repo/sigo", branch: "main", head: "1111111" }],
    checkout: { path: "/repo/sigo", branch: "main", head: null, behind: 0, linked: false },
  };
  const current = {
    version: 3,
    value: { spaces: [{ id: "sp-a", name: "a", tabs: [] }] },
    repositories: { "sp-a": projection },
    pendingRepositories: ["sp-a"],
  };
  // 推送只带布局：待定落点和仓库投影都沿用上一份读取。
  const pushed = mergeLayoutView(current, { version: 4, value: current.value });
  expect(pushed.pendingRepositories).toEqual(["sp-a"]);
  expect(pushed.repositories?.["sp-a"]?.commonDir).toBe("/repo/sigo/.git");

  // 落点恢复后的完整读取：服务端会给空的 pendingRepositories；即使旧服务省略，也归一为空。
  const recovered = mergeLayoutView(current, {
    version: 4,
    value: current.value,
    repositories: { "sp-a": projection },
  });
  expect(recovered.pendingRepositories).toEqual([]);
  const explicit = mergeLayoutView(current, {
    version: 4,
    value: current.value,
    repositories: { "sp-a": projection },
    pendingRepositories: [],
  });
  expect(explicit.pendingRepositories).toEqual([]);
});

test("旧查询结果不覆盖推送已经落地的新版本", () => {
  const current = { version: 3, value: { spaces: [] } };
  const stale = { version: 2, value: { spaces: [] } };
  expect(mergeLayoutView(current, stale)).toBe(current);
  // layoutQuery 的 structuralSharing 用同一个合并：React Query 拿到旧响应也保留新快照。
  const sharing = layoutQuery(computer, "core-1").structuralSharing;
  expect(typeof sharing).toBe("function");
  if (typeof sharing !== "function") throw new Error("layoutQuery 没有合并函数。");
  expect(sharing(current, stale)).toBe(current);
  expect(sharing(stale, current)).toEqual(current);
  // 同版本、内容相同：保留旧对象引用，空闲轮询和重复回执不触发重渲。
  const same = { version: 3, value: { spaces: [] } };
  expect(mergeLayoutView(current, same)).toBe(current);
  expect(sharing(current, same)).toBe(current);
});

test("推送连上后立刻断开时逐步退避，不按最短间隔反复重连", async () => {
  vi.useFakeTimers();
  try {
    const calls: number[] = [];
    const live = {
      target: { via: "local", environmentId: "env-live" },
      api: {
        post: async () => {
          calls.push(Date.now());
          return new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.close();
              },
            }),
            { status: 200 },
          );
        },
      },
    } as unknown as EnvironmentClient;
    const { unmount } = renderHook(() => useLayoutLive(live, "core-1"), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(calls).toHaveLength(1);
    // 第一次重连要等 500ms；如果收到 200 就复位，会在这里立刻再连一次。
    await act(async () => {
      await vi.advanceTimersByTimeAsync(499);
    });
    expect(calls).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(calls).toHaveLength(2);
    // 第二次是 1 秒。
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999);
    });
    expect(calls).toHaveLength(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(calls).toHaveLength(3);
    unmount();
  } finally {
    vi.useRealTimers();
  }
});

test("create-terminal 遇服务端 504 outcome_unknown 或发出后断线抛出 LayoutWriteOutcomeUnknown 且绝不重试", async () => {
  let editCalls = 0;
  let mode: "server_unknown" | "network_drop" | "definite_reject" = "server_unknown";
  const target = {
    target: { via: "local", environmentId: "env-write-unknown" },
    api: {
      post: (path: string) => {
        if (path !== "/api/layout/edit") {
          return { json: async () => ({ version: 1, value: { spaces: [] } }) };
        }
        editCalls += 1;
        if (mode === "server_unknown") {
          return ky.post("http://localhost/unknown", {
            retry: 0,
            fetch: async () =>
              new Response(JSON.stringify({ error: "outcome_unknown", outcomeUnknown: true }), {
                status: 504,
                headers: { "Content-Type": "application/json" },
              }),
          });
        }
        if (mode === "network_drop") {
          return {
            json: async () => {
              throw new TypeError("Failed to fetch");
            },
          };
        }
        return ky.post("http://localhost/reject", {
          retry: 0,
          fetch: async () =>
            new Response(JSON.stringify({ error: "control_denied" }), {
              status: 403,
              headers: { "Content-Type": "application/json" },
            }),
        });
      },
    },
  } as unknown as EnvironmentClient;

  const { result } = renderHook(() => useLayout(target, "core-1"), { wrapper });
  await waitFor(() => expect(result.current.layout.data?.version).toBe(1));

  const intent: LayoutIntent = {
    kind: "create-terminal",
    id: crypto.randomUUID(),
    placement: { kind: "tab", spaceId: "sp-a" },
    run: { kind: "shell" },
    worktree: null,
  };

  // 1. 服务端返回 504 outcome_unknown -> LayoutWriteOutcomeUnknown，仅发出 1 次
  await expect(
    act(async () => {
      await result.current.edit.mutateAsync({ version: 1, intent });
    }),
  ).rejects.toBeInstanceOf(LayoutWriteOutcomeUnknown);
  expect(editCalls).toBe(1);

  // 2. 发出后网络中断 -> LayoutWriteOutcomeUnknown，仅发出 1 次
  mode = "network_drop";
  await expect(
    act(async () => {
      await result.current.edit.mutateAsync({ version: 1, intent });
    }),
  ).rejects.toBeInstanceOf(LayoutWriteOutcomeUnknown);
  expect(editCalls).toBe(2);

  // 3. 明确拒绝（403）-> 保持 HTTPError（非 LayoutWriteOutcomeUnknown / 非 LayoutWriteUnsent）
  mode = "definite_reject";
  let caught: unknown;
  await act(async () => {
    try {
      await result.current.edit.mutateAsync({ version: 1, intent });
    } catch (error) {
      caught = error;
    }
  });
  expect(caught).not.toBeInstanceOf(LayoutWriteOutcomeUnknown);
  expect(caught).not.toBeInstanceOf(LayoutWriteUnsent);
  expect(editCalls).toBe(3);

  // 4. 发出前缺少 computer -> LayoutWriteUnsent（未发送）
  const disconnected = renderHook(() => useLayout(undefined, "core-1"), { wrapper });
  await expect(
    act(async () => {
      await disconnected.result.current.edit.mutateAsync({ version: 1, intent });
    }),
  ).rejects.toBeInstanceOf(LayoutWriteUnsent);
});

test("useLayoutLiveBatch 多 core 复用单条 /api/layout/watch 流并按 coreId 分别写回缓存", async () => {
  const payloads: unknown[] = [];
  const encoder = new TextEncoder();
  const client = {
    target: { via: "local", environmentId: "env-batch" },
    api: {
      post: async (_path: string, options?: { json?: unknown }) => {
        payloads.push(options?.json);
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  JSON.stringify({
                    kind: "snapshot",
                    coreId: "core-a",
                    snapshot: { version: 2, value: { spaces: [] } },
                  }) +
                    "\n" +
                    JSON.stringify({
                      kind: "snapshot",
                      coreId: "core-b",
                      snapshot: { version: 5, value: { spaces: [] } },
                    }) +
                    "\n",
                ),
              );
            },
          }),
          { status: 200 },
        );
      },
    },
  } as unknown as EnvironmentClient;

  const queryClient = new QueryClient();
  const localWrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  const { result, unmount } = renderHook(
    () => {
      useLayoutLiveBatch(client, ["core-b", "core-a"]);
      return {
        liveA: useLayoutPushAvailable(client, "core-a"),
        liveB: useLayoutPushAvailable(client, "core-b"),
      };
    },
    { wrapper: localWrapper },
  );

  await waitFor(() => expect(result.current).toEqual({ liveA: true, liveB: true }));
  expect(payloads).toEqual([{ coreIds: ["core-a", "core-b"] }]);
  expect(queryClient.getQueryData(["layout", "env-batch", "core-a"])).toMatchObject({ version: 2 });
  expect(queryClient.getQueryData(["layout", "env-batch", "core-b"])).toMatchObject({ version: 5 });
  unmount();
});
