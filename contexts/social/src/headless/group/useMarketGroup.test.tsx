// 嵌入预览的拉取闸（ADR-0284 §1，SIGLA-2299）：只在预览可见时每 10 秒拉；不可见 / 页面在后台时一次都不多发。
// 后台那一半交给 React Query 的 focusManager（web 接 visibilitychange、mobile 壳接 AppState），
// 这里直接切 focused 断言 `refetchIntervalInBackground` 的默认行为。
// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createRuntimeProvider } from "@sigla/runtime-registry";

import type { SocialGroupClient } from "../../application/ports/groupTransport";
import type { MarketGroupResponse } from "../../domain/value-objects/groupProtocol";
import { createSocialRuntime, socialRuntimeSlot } from "../socialRuntime";
import { useKnownMarketGroupState, useMarketGroup } from "./useMarketGroup";

const SocialRuntimeProvider = createRuntimeProvider(socialRuntimeSlot, createSocialRuntime);

const ACTIVE: MarketGroupResponse = {
  state: "active",
  groupId: "grp_1",
  name: "BTC",
  origin: "asset",
  official: true,
  memberCount: 2,
  onlineCount: 3,
  messages: [],
  headSeq: 7,
};

function fakeClient(marketGroup: () => Promise<MarketGroupResponse>): SocialGroupClient {
  return {
    http: {
      marketGroup,
      heads: vi.fn(),
      create: vi.fn(),
      view: vi.fn(),
      join: vi.fn(),
      leave: vi.fn(),
      connect: vi.fn(),
      history: vi.fn(),
      pins: vi.fn(),
      speakers: vi.fn(),
      joinMarketGroup: vi.fn(),
      marketGroups: vi.fn(),
      searchGroups: vi.fn(),
      groupDirectory: vi.fn(),
      moderateMessage: vi.fn(),
      moderateMember: vi.fn(),
      setSlowMode: vi.fn(),
      reportMessage: vi.fn(),
      reportUser: vi.fn(),
      reportGroup: vi.fn(),
      reports: vi.fn(),
      resolveReport: vi.fn(),
      appeals: vi.fn(),
      submitAppeal: vi.fn(),
      groupAppeals: vi.fn(),
      decideGroupAppeal: vi.fn(),
      createInviteLink: vi.fn(),
      inviteLinks: vi.fn(async () => []),
      revokeInviteLink: vi.fn(),
      invitePreview: vi.fn(),
      joinByInvite: vi.fn(),
      joinRequests: vi.fn(async () => []),
      decideJoinRequest: vi.fn(),
      inviteMember: vi.fn(),
      respondInvitation: vi.fn(),
      setApprovalRequired: vi.fn(),
      members: vi.fn(),
      createChannel: vi.fn(),
      updateChannel: vi.fn(),
      deleteChannel: vi.fn(),
      renameGroup: vi.fn(),
      setMemberRole: vi.fn(),
      transferOwner: vi.fn(),
      dissolveGroup: vi.fn(),
      moderationSettings: vi.fn(),
      setRaidMode: vi.fn(),
      appendLinkHost: vi.fn(),
      replaceBlockedTerms: vi.fn(),
      systemNotifications: vi.fn(),
      markSystemNotificationsRead: vi.fn(),
      invitationPrecheck: vi.fn(),
      updateGroupProfile: vi.fn(),
      removeGroupIcon: vi.fn(),
      bans: vi.fn(),
      removeLinkHost: vi.fn(),
    },
    socket: { open: vi.fn() },
    media: { upload: vi.fn(), source: vi.fn(), uploadIcon: vi.fn() },
  };
}

function wrapperWith(client: SocialGroupClient) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(
        SocialRuntimeProvider,
        { deps: { dm: null, replica: null, groups: client } },
        children,
      ),
    );
  };
}

describe("useMarketGroup", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    focusManager.setFocused(true);
  });

  afterEach(() => {
    focusManager.setFocused(undefined);
    vi.useRealTimers();
  });

  it("不可见：一次请求都不发", async () => {
    const marketGroup = vi.fn(async () => ACTIVE);
    renderHook(() => useMarketGroup("perp:BTC", false), {
      wrapper: wrapperWith(fakeClient(marketGroup)),
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(marketGroup).not.toHaveBeenCalled();
  });

  it("可见时立即拉一次，之后每 10 秒一次；页面在后台时停拉，回前台继续", async () => {
    const marketGroup = vi.fn(async () => ACTIVE);
    const { result } = renderHook(() => useMarketGroup("perp:BTC", true), {
      wrapper: wrapperWith(fakeClient(marketGroup)),
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.group).toEqual(ACTIVE);
    expect(marketGroup).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(marketGroup).toHaveBeenCalledTimes(2);

    // 页面隐藏：focusManager 变 unfocused，refetchInterval 不再跑。
    act(() => focusManager.setFocused(false));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(marketGroup).toHaveBeenCalledTimes(2);

    // 回前台：重新聚焦拉一次（staleTime 已过），之后节拍继续。
    await act(async () => {
      focusManager.setFocused(true);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(marketGroup).toHaveBeenCalledTimes(3);
  });

  it("已知状态只读缓存不发请求；页签拉到 none 之后才变 none（SIGLA-2319）", async () => {
    const marketGroup = vi.fn(async (): Promise<MarketGroupResponse> => ({
      ...ACTIVE,
      state: "none",
      groupId: null,
    }));
    const { result, rerender } = renderHook(
      ({ visible }: { visible: boolean }) => ({
        known: useKnownMarketGroupState("perp:X"),
        entry: useMarketGroup("perp:X", visible),
      }),
      { wrapper: wrapperWith(fakeClient(marketGroup)), initialProps: { visible: false } },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(marketGroup).not.toHaveBeenCalled();
    expect(result.current.known).toBeNull();

    rerender({ visible: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.known).toBe("none");
  });
});
