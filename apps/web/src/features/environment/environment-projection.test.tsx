import { ENVIRONMENT_STREAM_PATH, type EnvironmentStreamEvent } from "@sigo/environment/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import ky from "ky";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { EnvironmentClient } from "./environment-api.ts";
import {
  resetEnvironmentProjectionStores,
  useEnvironmentProjection,
} from "./environment-projection.ts";

function makeSnapshotEvent(
  revision: number,
  generation: number,
  terminals: {
    address: string;
    name?: string | null;
    title?: string;
    state: "live" | "finished";
  }[],
): EnvironmentStreamEvent {
  return {
    kind: "snapshot",
    revision,
    generation,
    reason: "initial",
    localCore: {
      state: "connected",
      generation,
      freshness: "fresh",
      lastSyncedAt: 1_000,
    },
    machines: [],
    directory: {
      environmentId: "env-web-1",
      name: "Mac",
      freshness: "fresh",
      coreStatus: {
        state: "connected",
        generation,
        freshness: "fresh",
        lastSyncedAt: 1_000,
      },
      cores: [
        {
          coreId: "core-1",
          name: "默认 core",
          freshness: "fresh",
          terminals: terminals.map((t) => ({
            address: t.address,
            name: t.name ?? null,
            title: t.title ?? "",
            state: t.state,
          })),
        },
      ],
    },
  };
}

function makeStreamResponse(
  onStart: (push: (event: EnvironmentStreamEvent) => void, close: () => void) => void,
) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      onStart(
        (event) => controller.enqueue(encoder.encode(JSON.stringify(event) + "\n")),
        () => controller.close(),
      );
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "application/x-ndjson" },
  });
}

function Probe({ client }: { client: EnvironmentClient }) {
  const state = useEnvironmentProjection(client, true, true);
  const terminals = state.projection?.directory.cores[0]?.terminals ?? [];
  return (
    <div>
      <span data-testid="status">{state.status}</span>
      <span data-testid="freshness">{state.projection?.localCore.freshness ?? "none"}</span>
      <span data-testid="terminals">
        {terminals.map((t) => `${t.address}:${t.title}`).join(",")}
      </span>
    </div>
  );
}

afterEach(() => {
  resetEnvironmentProjectionStores();
  vi.unstubAllGlobals();
});

describe("Web/Desktop EnvironmentProjectionStore", () => {
  test("消费首帧快照、增量与状态，遇跳号自动重连并收敛到新快照，不轮询 /api/terminals", async () => {
    const requestedPaths: string[] = [];
    const streams: {
      push: (event: EnvironmentStreamEvent) => void;
      close: () => void;
    }[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url, "http://localhost").pathname;
      requestedPaths.push(pathname);
      if (pathname !== ENVIRONMENT_STREAM_PATH) {
        return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
      }
      return makeStreamResponse((push, close) => {
        streams.push({ push, close });
      });
    };

    const NodeRequest = Request;
    vi.stubGlobal(
      "Request",
      class extends NodeRequest {
        constructor(input: RequestInfo | URL, init?: RequestInit) {
          super(typeof input === "string" ? new URL(input, window.location.href) : input, init);
        }
      },
    );

    const client: EnvironmentClient = {
      target: { via: "local", environmentId: "env-web-1" },
      api: ky.create({ retry: 0, timeout: false, fetch: mockFetch }),
      connection: undefined,
      keyScope: "local",
    };

    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <Probe client={client} />
      </QueryClientProvider>,
    );

    // 等待首条流建立并推入首帧快照。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(streams).toHaveLength(1);
    await act(async () => {
      streams[0]!.push(makeSnapshotEvent(1, 1, [{ address: "t1", title: "v1", state: "live" }]));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByTestId("status")).toHaveTextContent("ready");
    expect(screen.getByTestId("terminals")).toHaveTextContent("t1:v1");

    // 推入顺序增量与 syncing 状态。
    await act(async () => {
      streams[0]!.push({
        kind: "delta",
        revision: 2,
        generation: 1,
        coreId: "core-1",
        upserts: [{ address: "t1", name: null, title: "v2", state: "live" }],
      });
      streams[0]!.push({
        kind: "status",
        revision: 3,
        generation: 1,
        freshness: "syncing",
        localCore: {
          state: "connected",
          generation: 1,
          freshness: "syncing",
          lastSyncedAt: 1_000,
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByTestId("terminals")).toHaveTextContent("t1:v2");
    expect(screen.getByTestId("freshness")).toHaveTextContent("syncing");

    // 推入跳号增量（revision 9 != 3 + 1）：触发客户端立即重连并接收新快照收敛。
    await act(async () => {
      streams[0]!.push({
        kind: "delta",
        revision: 9,
        generation: 1,
        coreId: "core-1",
        upserts: [{ address: "t9", name: null, title: "skipped", state: "live" }],
      });
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    expect(streams).toHaveLength(2);
    await act(async () => {
      streams[1]!.push(
        makeSnapshotEvent(10, 1, [
          { address: "t1", title: "resynced", state: "live" },
          { address: "t2", title: "new", state: "live" },
        ]),
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByTestId("terminals")).toHaveTextContent("t1:resynced,t2:new");
    expect(screen.getByTestId("freshness")).toHaveTextContent("fresh");
    // 全程没有触发任何 /api/terminals 轮询。
    expect(requestedPaths.every((p) => p === ENVIRONMENT_STREAM_PATH)).toBe(true);
  });
});
