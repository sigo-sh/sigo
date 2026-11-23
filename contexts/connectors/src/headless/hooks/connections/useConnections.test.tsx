// @vitest-environment jsdom
// 连接授予（SIGLA-2390，ADR-0295 §4）：降级 / 持平乐观改缓存、失败回滚；升级不乐观——服务端回了才落，等待中报 pendingUpgrade。
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { GrantLevel } from "../../../domain/connections/connection";
import type { ConnectionView } from "../../../domain/connections/connectionProtocol";
import type {
  ConnectorsRuntime,
  OwnerSessionRef,
} from "../../../infrastructure/client/connectorsRuntime";
import { connectorsRuntimeSlot } from "../../providers/connectorsRuntimeSlot";
import { connectionsKey } from "./connectionKeys";
import { useSetConnectionGrant } from "./useConnections";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const PLATFORM = createTestPlatformRuntime();
const SESSION = { userId: "u1", walletAddress: "0xabc" } as OwnerSessionRef;

const mocks = vi.hoisted(() => ({ setConnectionGrant: vi.fn() }));

vi.mock("../../../infrastructure/client/connectorsApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../infrastructure/client/connectorsApi")>()),
  createConnectorsApi: () => ({ setConnectionGrant: mocks.setConnectionGrant }),
}));

const RUNTIME: ConnectorsRuntime = {
  botOrigin: () => "https://bot.test",
  readOwnerCredential: () => Promise.resolve({ kind: "ok", accessToken: "token" }),
  settleRejectedSession: () => Promise.resolve("cleared"),
  visibility: { isVisible: () => true, subscribe: () => () => undefined },
};

const HL = (level: GrantLevel): ConnectionView => ({
  connectionId: "hl",
  connectorId: "hl",
  title: "Hyperliquid",
  alias: "hl",
  externalAccount: null,
  status: "active",
  builtin: true,
  writable: true,
  writeAuthorized: true,
  needsNoTrainingModel: false,
  grants: [{ botId: "b1", level, writeMode: "ask" }],
  files: null,
});

const updated = (view: ConnectionView) => ({ kind: "updated" as const, connection: view });

function mount(level: GrantLevel) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: 0 } } });
  client.setQueryData(connectionsKey(RUNTIME, "testnet", SESSION), [HL(level)]);
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(
      RuntimeRegistryProvider,
      {
        create: () => [
          bindRuntime(connectorsRuntimeSlot, RUNTIME),
          bindRuntime(platformRuntimeSlot, PLATFORM),
        ],
      },
      createElement(QueryClientProvider, { client }, children),
    );
  const hook = renderHook(() => useSetConnectionGrant(SESSION), { wrapper });
  return { client, hook };
}

const cached = (client: QueryClient) =>
  client.getQueryData<readonly ConnectionView[]>(connectionsKey(RUNTIME, "testnet", SESSION))?.[0]
    ?.grants[0]?.level;

beforeEach(() => {
  mocks.setConnectionGrant.mockReset();
});

describe("useSetConnectionGrant", () => {
  it("降级：PUT 带级别，回执前缓存已改，回执覆盖缓存", async () => {
    let resolve: (value: ReturnType<typeof updated>) => void = () => undefined;
    mocks.setConnectionGrant.mockReturnValue(new Promise((r) => (resolve = r)));
    const { client, hook } = mount("write");
    await act(async () =>
      hook.result.current.setGrant({ connectionId: "hl", botId: "b1", level: "off" }),
    );
    expect(mocks.setConnectionGrant).toHaveBeenCalledWith("hl", "b1", { level: "off" });
    expect(cached(client)).toBe("off");
    expect(hook.result.current.pendingUpgrade).toBeUndefined();
    await act(async () => resolve(updated(HL("off"))));
    expect(cached(client)).toBe("off");
  });

  it("降级失败 ⇒ 回滚", async () => {
    mocks.setConnectionGrant.mockRejectedValue(new Error("boom"));
    const { client, hook } = mount("write");
    await act(async () =>
      hook.result.current.setGrant({ connectionId: "hl", botId: "b1", level: "read" }),
    );
    expect(cached(client)).toBe("write");
  });

  it("升级不乐观：等待中缓存不变、报 pendingUpgrade；回了才落", async () => {
    let resolve: (value: ReturnType<typeof updated>) => void = () => undefined;
    mocks.setConnectionGrant.mockReturnValue(new Promise((r) => (resolve = r)));
    const { client, hook } = mount("read");
    await act(async () =>
      hook.result.current.setGrant({ connectionId: "hl", botId: "b1", level: "write" }),
    );
    expect(cached(client)).toBe("read");
    await waitFor(() => expect(hook.result.current.pendingUpgrade).toBeDefined());
    expect(hook.result.current.pendingUpgrade).toEqual({
      connectionId: "hl",
      botId: "b1",
      level: "write",
    });
    await act(async () => resolve(updated(HL("write"))));
    expect(cached(client)).toBe("write");
    await waitFor(() => expect(hook.result.current.pendingUpgrade).toBeUndefined());
  });

  it("升级失败 ⇒ 保持原级别", async () => {
    mocks.setConnectionGrant.mockRejectedValue(new Error("boom"));
    const { client, hook } = mount("off");
    await act(async () =>
      hook.result.current.setGrant({ connectionId: "hl", botId: "b1", level: "read" }),
    );
    expect(cached(client)).toBe("off");
  });
});
