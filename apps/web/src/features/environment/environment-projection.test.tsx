import { ENVIRONMENT_STREAM_PATH, type EnvironmentStreamEvent } from "@sigo/environment/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import ky from "ky";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { EnvironmentClient } from "./environment-api.ts";
import {
  clearEnvironmentSignedOut,
  markEnvironmentSignedOut,
  probeEnvironmentProjection,
  reconnectEnvironmentProjection,
  resetEnvironmentProjectionStores,
  useEnvironmentProjection,
} from "./environment-projection.ts";
import { clearWaitingApproval, loadWaitingApproval } from "./remote-access.ts";

vi.mock("./device-key.ts", async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const publicKey = { kty: "EC" as const, crv: "P-256" as const, x: jwk.x!, y: jwk.y! };
  return {
    getOrCreateDeviceKey: async () => pair,
    loadDeviceKey: async () => pair,
    devicePublicKey: async () => publicKey,
    signChallenge: async (_key: CryptoKeyPair, _purpose: string, challenge: string) => ({
      challenge,
      key: publicKey,
      signature: "A".repeat(86),
    }),
  };
});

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

function Probe({ client, host = true }: { client: EnvironmentClient; host?: boolean }) {
  const state = useEnvironmentProjection(client, host, true);
  const terminals = state.projection?.directory.cores[0]?.terminals ?? [];
  return (
    <div>
      <span data-testid="status">{state.status}</span>
      <span data-testid="transport">{state.transportScope}</span>
      <span data-testid="core-unavailable">{String(state.coreUnavailable)}</span>
      <span data-testid="refusal">{state.refusal ?? "none"}</span>
      <span data-testid="freshness">{state.projection?.localCore.freshness ?? "none"}</span>
      <span data-testid="recoveries">{state.recoveries}</span>
      <span data-testid="terminals">
        {terminals.map((t) => `${t.address}:${t.title}`).join(",")}
      </span>
    </div>
  );
}

function stubRelativeRequest() {
  const NodeRequest = Request;
  vi.stubGlobal(
    "Request",
    class extends NodeRequest {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        super(typeof input === "string" ? new URL(input, window.location.href) : input, init);
      }
    },
  );
}

function makeRelayClient(mockFetch: typeof fetch, id = "env-relay-1"): EnvironmentClient {
  return {
    target: {
      via: "relay",
      service: new URL("https://relay.example.test"),
      environmentId: id,
      account: {
        environments: async () => [
          {
            id,
            name: "Lab Mac",
            publicKey: "pin-1",
            linkedAt: new Date(1_000),
            online: true,
            latencyMs: 12,
            lastSeenAt: new Date(1_000),
          },
        ],
        token: async () => "jwt-token",
        grant: async () => "grant-token",
        label: () => ({ name: "Chrome", kind: "browser" }),
      },
    },
    api: ky.create({ retry: 0, timeout: false, fetch: mockFetch }),
    connection: {
      environment: async () => ({ name: "Lab Mac", publicKey: "pin-1" }),
      pin: async () => "pin-1",
      credential: async () => "jwt-token",
      grant: async () => "grant-token",
      label: () => ({ name: "Chrome", kind: "browser" }),
    },
    keyScope: `device:https://relay.example.test:${id}`,
  };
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

    // Wait for the initial stream to open and push the first snapshot frame.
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

    // Push an in-order delta and syncing status.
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

    // Push a gapped delta (revision 9 != 3 + 1): triggers immediate client reconnect and converges on the new snapshot.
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
    // Zero /api/terminals polling requests throughout.
    expect(requestedPaths.every((p) => p === ENVIRONMENT_STREAM_PATH)).toBe(true);
  });

  test("本机浏览器（host=false）消费统一投影流，区分 Companion 不可达与 503 core_unavailable", async () => {
    stubRelativeRequest();
    let mode: "core_unavailable" | "network_down" | "stream" = "core_unavailable";
    const streams: {
      push: (event: EnvironmentStreamEvent) => void;
      close: () => void;
    }[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url, "http://localhost").pathname;
      if (pathname !== ENVIRONMENT_STREAM_PATH) {
        return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
      }
      if (mode === "core_unavailable") {
        return new Response(JSON.stringify({ error: "core_unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (mode === "network_down") {
        throw new TypeError("Failed to fetch");
      }
      return makeStreamResponse((push, close) => {
        streams.push({ push, close });
      });
    };

    const client: EnvironmentClient = {
      target: { via: "local", environmentId: "env-browser-local" },
      api: ky.create({ retry: 0, timeout: false, fetch: mockFetch }),
      connection: undefined,
      keyScope: "local",
    };

    render(
      <QueryClientProvider client={new QueryClient()}>
        <Probe client={client} host={false} />
      </QueryClientProvider>,
    );

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    expect(screen.getByTestId("transport")).toHaveTextContent("connected");
    expect(screen.getByTestId("core-unavailable")).toHaveTextContent("true");

    // Switch to Companion unreachable: transport scope becomes companion_unavailable and coreUnavailable resets to false.
    mode = "network_down";
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    expect(screen.getByTestId("transport")).toHaveTextContent("companion_unavailable");
    expect(screen.getByTestId("core-unavailable")).toHaveTextContent("false");

    // Restore connectivity and push the initial snapshot.
    mode = "stream";
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_100));
    });
    expect(streams.length).toBeGreaterThanOrEqual(1);
    await act(async () => {
      streams[0]!.push(makeSnapshotEvent(1, 1, [{ address: "t1", title: "ok", state: "live" }]));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByTestId("status")).toHaveTextContent("ready");
    expect(screen.getByTestId("transport")).toHaveTextContent("connected");
    expect(screen.getByTestId("terminals")).toHaveTextContent("t1:ok");
  });

  test("经中继 Web：首次 401 自动换会话并订阅 /api/environment/stream，Access 撤销后立即终止并停止静默重试", async () => {
    stubRelativeRequest();
    let hasSession = false;
    let revoked = false;
    let streamRequests = 0;
    const requestedPaths: string[] = [];
    const streams: {
      push: (event: EnvironmentStreamEvent) => void;
      close: () => void;
    }[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url, "http://localhost").pathname;
      requestedPaths.push(pathname);
      const rawBody =
        typeof init?.body === "string"
          ? init.body
          : input instanceof Request
            ? await input.clone().text()
            : "";
      const body = rawBody ? (JSON.parse(rawBody) as { purpose?: string }) : {};

      if (pathname === "/api/challenge") {
        if (body.purpose === "directory" && (!hasSession || revoked)) {
          return new Response(JSON.stringify({ error: "session_required" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ challenge: "C".repeat(43) }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (pathname === "/api/connect") {
        if (revoked) {
          return new Response(JSON.stringify({ error: "untrusted_device" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }
        hasSession = true;
        return new Response(JSON.stringify({ connected: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (pathname === "/api/grant") {
        if (revoked) {
          return new Response(JSON.stringify({ error: "device_revoked" }), {
            status: 403,
            headers: { "Content-Type": "application/json" },
          });
        }
        hasSession = true;
        return new Response(JSON.stringify({ trusted: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (pathname === ENVIRONMENT_STREAM_PATH) {
        streamRequests += 1;
        if (!hasSession || revoked) {
          return new Response(JSON.stringify({ error: "session_required" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }
        return makeStreamResponse((push, close) => {
          streams.push({ push, close });
        });
      }
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    };

    const client = makeRelayClient(mockFetch, "env-relay-revoke");
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Probe client={client} host={false} />
      </QueryClientProvider>,
    );

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    expect(streams).toHaveLength(1);
    await act(async () => {
      streams[0]!.push(
        makeSnapshotEvent(1, 1, [{ address: "t7", title: "relay-ok", state: "live" }]),
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByTestId("status")).toHaveTextContent("ready");
    expect(screen.getByTestId("transport")).toHaveTextContent("connected");
    expect(screen.getByTestId("terminals")).toHaveTextContent("t7:relay-ok");
    expect(requestedPaths.includes("/api/terminals")).toBe(false);

    // Simulate server revoking the device and closing the stream: client detects immediately, clears protected directory, and stops silent retries.
    revoked = true;
    hasSession = false;
    await act(async () => {
      streams[0]!.close();
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(screen.getByTestId("status")).toHaveTextContent("refused");
    expect(screen.getByTestId("refusal")).toHaveTextContent("device_revoked");
    expect(screen.getByTestId("transport")).toHaveTextContent("unauthorized");
    expect(screen.getByTestId("terminals")).toHaveTextContent("");

    // Wait past the backoff interval to verify silent retries have stopped.
    const requestsAfterRevoke = streamRequests;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    expect(streamRequests).toBe(requestsAfterRevoke);
  });

  test("经中继 Web：显式退出电脑后立即断开并停止重连", async () => {
    stubRelativeRequest();
    let streamRequests = 0;
    const streams: {
      push: (event: EnvironmentStreamEvent) => void;
      close: () => void;
    }[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url, "http://localhost").pathname;
      if (pathname === "/api/challenge") {
        return new Response(JSON.stringify({ challenge: "D".repeat(43) }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (pathname === ENVIRONMENT_STREAM_PATH) {
        streamRequests += 1;
        return makeStreamResponse((push, close) => {
          streams.push({ push, close });
        });
      }
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    };

    const client = makeRelayClient(mockFetch, "env-relay-signout");
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Probe client={client} host={false} />
      </QueryClientProvider>,
    );

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    await act(async () => {
      streams[0]!.push(makeSnapshotEvent(1, 1, [{ address: "t1", title: "live", state: "live" }]));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByTestId("status")).toHaveTextContent("ready");

    await act(async () => {
      markEnvironmentSignedOut(client);
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screen.getByTestId("status")).toHaveTextContent("disconnected");
    expect(screen.getByTestId("transport")).toHaveTextContent("unauthorized");
    expect(screen.getByTestId("terminals")).toHaveTextContent("");

    const countAfterSignOut = streamRequests;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 650));
    });
    expect(streamRequests).toBe(countAfterSignOut);

    // Clear signed-out flag after re-authorization and force reconnect: resumes projection stream immediately and receives new snapshot.
    await act(async () => {
      clearEnvironmentSignedOut(client);
      await reconnectEnvironmentProjection(client, { force: true });
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    expect(streamRequests).toBe(countAfterSignOut + 1);
    await act(async () => {
      streams[1]!.push(
        makeSnapshotEvent(2, 1, [{ address: "t1", title: "reconnected", state: "live" }]),
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByTestId("status")).toHaveTextContent("ready");
    expect(screen.getByTestId("transport")).toHaveTextContent("connected");
    expect(screen.getByTestId("terminals")).toHaveTextContent("t1:reconnected");
  });

  test("等待批准被拒绝后保留本标签页等待记录，刷新重连仍展示 approval_denied 而不误退回 /api/grant", async () => {
    stubRelativeRequest();
    const service = new URL("https://relay.example.test");
    const environmentId = "env-relay-denied";
    const remote = { service, environmentId };
    sessionStorage.setItem(
      `sigo-relay-approval:${service.origin}:${environmentId}`,
      JSON.stringify({ code: "123-456", expiresAt: Date.now() + 60_000 }),
    );
    const paths: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url, "http://localhost").pathname;
      paths.push(pathname);
      if (pathname === "/api/challenge") {
        return new Response(JSON.stringify({ error: "session_required" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (pathname === "/api/approval") {
        return new Response(JSON.stringify({ state: "denied" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    };

    try {
      const client = makeRelayClient(mockFetch, environmentId);
      const { unmount } = render(
        <QueryClientProvider client={new QueryClient()}>
          <Probe client={client} host={false} />
        </QueryClientProvider>,
      );
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 60));
      });
      expect(screen.getByTestId("status")).toHaveTextContent("refused");
      expect(screen.getByTestId("refusal")).toHaveTextContent("approval_denied");
      expect(loadWaitingApproval(remote)?.code).toBe("123-456");
      expect(paths).not.toContain("/api/grant");

      // Simulate full page reload: store resets while sessionStorage persists; re-subscribing still checks only /api/approval and keeps approval_denied.
      unmount();
      resetEnvironmentProjectionStores();
      render(
        <QueryClientProvider client={new QueryClient()}>
          <Probe client={client} host={false} />
        </QueryClientProvider>,
      );
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 60));
      });
      expect(screen.getByTestId("status")).toHaveTextContent("refused");
      expect(screen.getByTestId("refusal")).toHaveTextContent("approval_denied");
      expect(paths).not.toContain("/api/grant");
    } finally {
      clearWaitingApproval(remote);
    }
  });

  test("断联后建连进行中时，probeEnvironmentProjection 不打断在途建连请求", async () => {
    stubRelativeRequest();
    let streamCalls = 0;
    let secondDialAborted = false;
    let resolveSecondDial: (() => void) | undefined;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url, "http://localhost").pathname;
      if (pathname === ENVIRONMENT_STREAM_PATH) {
        streamCalls += 1;
        if (streamCalls === 1) {
          throw new TypeError("Failed to fetch");
        }
        const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
        await new Promise<void>((resolve, reject) => {
          resolveSecondDial = resolve;
          signal?.addEventListener(
            "abort",
            () => {
              secondDialAborted = true;
              reject(signal.reason ?? new Error("aborted"));
            },
            { once: true },
          );
        });
        return makeStreamResponse((push) => {
          push(makeSnapshotEvent(1, 1, [{ address: "t1", title: "ok", state: "live" }]));
        });
      }
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    };

    const client: EnvironmentClient = {
      target: { via: "local", environmentId: "env-probe-inflight" },
      api: ky.create({ retry: 0, fetch: mockFetch }),
      connection: undefined,
      keyScope: "local",
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Probe client={client} host={true} />
      </QueryClientProvider>,
    );

    // Wait for the 1st failure to enter backoff, then wake immediately to start the 2nd in-flight dial.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    expect(streamCalls).toBe(1);
    await act(async () => {
      probeEnvironmentProjection(client);
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(streamCalls).toBe(2);

    // Probe again while the 2nd dial is in-flight: must not abort this dial.
    await act(async () => {
      probeEnvironmentProjection(client);
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(secondDialAborted).toBe(false);
    expect(streamCalls).toBe(2);

    await act(async () => {
      resolveSecondDial?.();
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    expect(screen.getByTestId("status")).toHaveTextContent("ready");
    expect(screen.getByTestId("transport")).toHaveTextContent("connected");
  });
});
