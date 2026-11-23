// 群头拉取（ADR-0281 §5，SIGLA-2290）：列表可见才拉；不可见（或数据断）一次请求都不发。
// 20 秒节拍由 React Query 的 refetchInterval 表达，这里只钉「不可见就停」这条 AC。
// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { createRuntimeProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import type { SocialGroupClient } from "../../application/ports/groupTransport";
import { createSocialRuntime, socialRuntimeSlot } from "../socialRuntime";
import { useGroupHeads } from "./useGroupHeads";

const SocialRuntimeProvider = createRuntimeProvider(socialRuntimeSlot, createSocialRuntime);

function fakeClient(heads: () => Promise<never>): SocialGroupClient {
  return {
    http: {
      heads,
      create: vi.fn(),
      view: vi.fn(),
      join: vi.fn(),
      leave: vi.fn(),
      connect: vi.fn(),
      history: vi.fn(),
      pins: vi.fn(),
      speakers: vi.fn(),
      marketGroup: vi.fn(),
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

function wrapperWith(groups: SocialGroupClient | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(
      QueryClientProvider,
      { client },
      createElement(SocialRuntimeProvider, { deps: { dm: null, replica: null, groups } }, children),
    );
  };
}

describe("useGroupHeads", () => {
  it("列表不可见：不发请求、不在加载", async () => {
    const heads = vi.fn(async () => ({ groups: [], at: "2026-11-10T00:00:00.000Z" }));
    const { result } = renderHook(
      () => useGroupHeads({ userId: "u1" }, ACTIVE_MARKET_DATA_DEMAND, false),
      { wrapper: wrapperWith(fakeClient(heads as never)) },
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(heads).not.toHaveBeenCalled();
    expect(result.current).toEqual({ heads: new Map(), isLoading: false });
  });

  it("列表可见：立即拉一次并落成群头表", async () => {
    const heads = vi.fn(async () => ({
      groups: [
        {
          groupId: "grp_1",
          name: "BTC",
          visibility: "public" as const,
          archived: false,
          myRole: "member" as const,
          channels: [],
          latest: null,
        },
      ],
      at: "2026-11-10T00:00:00.000Z",
    }));
    const { result } = renderHook(
      () => useGroupHeads({ userId: "u1" }, ACTIVE_MARKET_DATA_DEMAND, true),
      { wrapper: wrapperWith(fakeClient(heads as never)) },
    );
    await waitFor(() => expect(result.current.heads.get("grp_1")?.name).toBe("BTC"));
    expect(heads).toHaveBeenCalledTimes(1);
  });
});
