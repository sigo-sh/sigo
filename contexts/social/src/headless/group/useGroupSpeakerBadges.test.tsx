// 群持仓徽章的取数边界（SIGLA-2295）：只问屏上可见的发言者；地址来自发言者视图；显示哪条由 domain 算。
// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { createRuntimeProvider } from "@sigla/runtime-registry";

import type { SocialGroupClient } from "../../application/ports/groupTransport";
import type { GroupSpeakerPositionReader } from "../../infrastructure/hl/groupSpeakerPositions";
import { createSocialRuntime, socialRuntimeSlot } from "../socialRuntime";
import { useGroupSpeakerBadges } from "./useGroupSpeakerBadges";

const SocialRuntimeProvider = createRuntimeProvider(socialRuntimeSlot, createSocialRuntime);

function fakeClient(
  speakers: (
    ids: readonly string[],
  ) => Promise<{ speakers: { userId: string; address?: string }[] }>,
): SocialGroupClient {
  return {
    http: {
      speakers: vi.fn(async (_groupId: string, ids: readonly string[]) => speakers(ids)),
      create: vi.fn(),
      view: vi.fn(),
      join: vi.fn(),
      leave: vi.fn(),
      connect: vi.fn(),
      heads: vi.fn(),
      history: vi.fn(),
      pins: vi.fn(),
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

function wrapperWith(groups: SocialGroupClient, reader: GroupSpeakerPositionReader) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(
      QueryClientProvider,
      { client },
      createElement(
        SocialRuntimeProvider,
        { deps: { dm: null, replica: null, groups, speakerPositions: reader } },
        children,
      ),
    );
  };
}

const ADDRESS_1 = "0x1111111111111111111111111111111111111111";
const ADDRESS_2 = "0x2222222222222222222222222222222222222222";

describe("useGroupSpeakerBadges（SIGLA-2295）", () => {
  it("只对可见发言者取地址与持仓；徽章由 domain 算（最大名义价值）", async () => {
    const read = vi.fn(async (address: string) =>
      address === ADDRESS_1
        ? [
            { coin: "BTC", size: "0.1", positionValue: "8000", leverage: 5 },
            { coin: "ETH", size: "-2", positionValue: "4000", leverage: 10 },
          ]
        : [],
    );
    const speakers = vi.fn(async (ids: readonly string[]) =>
      ids.map((userId) => ({ userId, address: userId === "u1" ? ADDRESS_1 : ADDRESS_2 })),
    );
    const { result } = renderHook(
      () =>
        useGroupSpeakerBadges({
          groupId: "grp_1",
          origin: "user",
          senderIds: ["u1", "u2"],
        }),
      {
        wrapper: wrapperWith(
          fakeClient(async (ids) => ({ speakers: await speakers(ids) })),
          { read },
        ),
      },
    );
    await waitFor(() => expect(result.current.badgeFor("u1")).not.toBeNull());
    expect(result.current.badgeFor("u1")).toEqual({ coin: "BTC", isLong: true, leverage: 5 });
    expect(result.current.badgeFor("u2")).toBeNull();
    expect(read).toHaveBeenCalledWith(ADDRESS_1);
    expect(read).toHaveBeenCalledWith(ADDRESS_2);
    expect(speakers).toHaveBeenCalledWith(["u1"]);
    expect(speakers).toHaveBeenCalledWith(["u2"]);
  });

  it("未开启公开交易表现（没有地址）不读 HL；自动群无绑定不显示", async () => {
    const read = vi.fn(async () => [
      { coin: "BTC", size: "0.1", positionValue: "8000", leverage: 5 },
    ]);
    const { result } = renderHook(
      () =>
        useGroupSpeakerBadges({
          groupId: "grp_1",
          origin: "asset",
          senderIds: ["u1"],
        }),
      {
        wrapper: wrapperWith(
          fakeClient(async (ids) => ({ speakers: ids.map((userId) => ({ userId })) })),
          { read },
        ),
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(read).not.toHaveBeenCalled();
    expect(result.current.badgeFor("u1")).toBeNull();
  });

  it("自动群带绑定市场（SIGLA-2328）：只看绑定 perp 的仓位，别的币不露进来", async () => {
    const read = vi.fn(async () => [
      { coin: "BTC", size: "0.1", positionValue: "8000", leverage: 5 },
      { coin: "ETH", size: "-2", positionValue: "4000", leverage: 10 },
    ]);
    const { result } = renderHook(
      () =>
        useGroupSpeakerBadges({
          groupId: "grp_eth",
          origin: "asset",
          boundMarkets: ["perp:ETH", "spot:0x0d01dc56dcaaca66ad901c959b4011ec"],
          senderIds: ["u1"],
        }),
      {
        wrapper: wrapperWith(
          fakeClient(async (ids) => ({
            speakers: ids.map((userId) => ({ userId, address: ADDRESS_1 })),
          })),
          { read },
        ),
      },
    );
    await waitFor(() => expect(result.current.badgeFor("u1")).not.toBeNull());
    expect(result.current.badgeFor("u1")).toEqual({ coin: "ETH", isLong: false, leverage: 10 });
  });
});
