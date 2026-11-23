// @vitest-environment jsdom
// 账号绑定交接（SIGLA-2400，ADR-0295 §7）：要链接 → 交给壳（mobile 打开 Telegram）→ 等草稿 → 落成；到上限 / 过期 → failed；取消即删草稿。
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { ConnectionDraftView } from "../../../domain/connections/connectionDraft";
import { ConnectorsApiError } from "../../../infrastructure/client/connectorsApi";
import type {
  ConnectorsRuntime,
  OwnerSessionRef,
} from "../../../infrastructure/client/connectorsRuntime";
import { connectorsRuntimeSlot } from "../../providers/connectorsRuntimeSlot";
import { useLinkConnection } from "./useLinkConnection";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const PLATFORM = createTestPlatformRuntime();
const SESSION = { userId: "u1", walletAddress: "0xabc" } as OwnerSessionRef;
const LINK = `https://t.me/sigla_testnet_bot?start=${"a".repeat(64)}`;
const CODE = "c".repeat(43);

const mocks = vi.hoisted(() => ({
  linkConnection: vi.fn(),
  connectionDraft: vi.fn(),
  cancelConnectionDraft: vi.fn(),
  reviewConnectionDraft: vi.fn(),
  confirmConnectionDraft: vi.fn(),
}));

vi.mock("../../../infrastructure/client/connectorsApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../infrastructure/client/connectorsApi")>()),
  createConnectorsApi: () => mocks,
}));

const RUNTIME: ConnectorsRuntime = {
  botOrigin: () => "https://bot.test",
  readOwnerCredential: () => Promise.resolve({ kind: "ok", accessToken: "token" }),
  settleRejectedSession: () => Promise.resolve("cleared"),
  visibility: { isVisible: () => true, subscribe: () => () => undefined },
};

const DRAFT = (overrides: Partial<ConnectionDraftView>): ConnectionDraftView => ({
  draftId: "d1",
  connectorId: "telegram",
  status: "pending",
  connectionId: null,
  reconnected: false,
  failure: null,
  externalAccount: null,
  alias: null,
  ...overrides,
});

function mount(options: Parameters<typeof useLinkConnection>[2] = {}) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: 0 }, queries: { retry: 0 } },
  });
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
  return renderHook(() => useLinkConnection(SESSION, "mobile", options), { wrapper });
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.linkConnection.mockResolvedValue({
    draftId: "d1",
    linkUrl: LINK,
    expiresAt: "x",
    completionCode: CODE,
  });
  mocks.cancelConnectionDraft.mockResolvedValue(undefined);
});

describe("useLinkConnection", () => {
  it("要链接 → 交给壳 → waiting 带链接；草稿落成 → connected，回调一次", async () => {
    const onLink = vi.fn();
    const onConnected = vi.fn();
    mocks.connectionDraft.mockResolvedValueOnce(DRAFT({}));
    const { result } = mount({ onLink, onConnected });
    act(() => result.current.link("telegram", ["b1"]));
    expect(result.current.phase).toEqual({ kind: "starting", connectorId: "telegram" });
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    expect(result.current.phase).toMatchObject({ linkUrl: LINK });
    expect(onLink).toHaveBeenCalledWith(LINK);
    expect(mocks.linkConnection).toHaveBeenCalledWith("telegram", ["b1"], "mobile");

    mocks.connectionDraft.mockResolvedValue(
      DRAFT({ status: "active", connectionId: "c1", externalAccount: "@trader" }),
    );
    await waitFor(() => expect(result.current.phase.kind).toBe("connected"), { timeout: 5_000 });
    expect(result.current.phase).toMatchObject({ connectionId: "c1", externalAccount: "@trader" });
    expect(onConnected).toHaveBeenCalledTimes(1);
    expect(onConnected).toHaveBeenCalledWith({ connectionId: "c1", reconnected: false });
  });

  it("新 chat 点了 Start → confirm 带账号（凭回执里的完成码读）；确认 → connected（SIGLA-2380 review 第 1 条）", async () => {
    const onConnected = vi.fn();
    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "confirming" }));
    mocks.reviewConnectionDraft.mockResolvedValue(
      DRAFT({ status: "confirming", externalAccount: "@someone", alias: "someone" }),
    );
    const { result } = mount({ onConnected });
    act(() => result.current.link("telegram", ["b1"]));
    await waitFor(() =>
      expect(result.current.phase).toEqual({
        kind: "confirm",
        connectorId: "telegram",
        externalAccount: "@someone",
        submitting: false,
      }),
    );
    expect(mocks.reviewConnectionDraft).toHaveBeenCalledWith("d1", CODE);
    expect(onConnected).not.toHaveBeenCalled();

    mocks.confirmConnectionDraft.mockResolvedValue(
      DRAFT({ status: "active", connectionId: "c1", externalAccount: "@someone" }),
    );
    mocks.connectionDraft.mockResolvedValue(
      DRAFT({ status: "active", connectionId: "c1", externalAccount: "@someone" }),
    );
    act(() => result.current.confirm());
    await waitFor(() => expect(result.current.phase.kind).toBe("connected"));
    expect(mocks.confirmConnectionDraft).toHaveBeenCalledWith("d1", CODE, undefined);
    expect(onConnected).toHaveBeenCalledWith({ connectionId: "c1", reconnected: false });
  });

  it("到上限 → failed / connection_limit；过期 → failed / expired", async () => {
    mocks.linkConnection.mockRejectedValueOnce(new ConnectorsApiError("connection_limit"));
    const { result } = mount();
    act(() => result.current.link("telegram", []));
    await waitFor(() =>
      expect(result.current.phase).toMatchObject({ kind: "failed", reason: "connection_limit" }),
    );
    mocks.connectionDraft.mockResolvedValue(DRAFT({ status: "expired" }));
    act(() => result.current.link("telegram", []));
    await waitFor(() =>
      expect(result.current.phase).toMatchObject({ kind: "failed", reason: "expired" }),
    );
  });

  it("取消：删草稿、回空闲", async () => {
    mocks.connectionDraft.mockResolvedValue(DRAFT({}));
    const { result } = mount();
    act(() => result.current.link("telegram", []));
    await waitFor(() => expect(result.current.phase.kind).toBe("waiting"));
    act(() => result.current.cancel());
    expect(result.current.phase.kind).toBe("idle");
    await waitFor(() => expect(mocks.cancelConnectionDraft).toHaveBeenCalledWith("d1"));
  });
});
