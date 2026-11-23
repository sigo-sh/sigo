// @vitest-environment jsdom
// 社交摘要 hook（SIGLA-1929 → SIGLA-2134）：壳未接私信 / 未登录 → 空数组；接上后来源 = 收件箱连接器的会话行。
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { conversationBadgeCount } from "@sigla/conversation-store";
import { createRuntimeProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import { createFakeDirectConversation } from "../../testing/fakeDirectConversation";
import { createSocialRuntime, socialRuntimeSlot, type SocialRuntimeDeps } from "../socialRuntime";
import {
  dmConversationSummaryOf,
  groupConversationSummaryOf,
  useSocialConversationSummaries,
} from "./useSocialConversationSummaries";

const SocialRuntimeProvider = createRuntimeProvider(socialRuntimeSlot, createSocialRuntime);

function wrapperWith(deps: SocialRuntimeDeps) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(
      QueryClientProvider,
      { client },
      createElement(SocialRuntimeProvider, { deps }, children),
    );
  };
}

describe("useSocialConversationSummaries", () => {
  it("壳未接私信：空数组、不在加载", () => {
    const { result } = renderHook(
      () => useSocialConversationSummaries({ userId: "u1" }, ACTIVE_MARKET_DATA_DEMAND),
      { wrapper: wrapperWith({ dm: null, replica: null, groups: null }) },
    );
    expect(result.current).toEqual({ summaries: [], isLoading: false });
  });

  it("未登录：空数组、不在加载", () => {
    const fake = createFakeDirectConversation({ a: "a", b: "b" });
    const { result } = renderHook(
      () => useSocialConversationSummaries(null, ACTIVE_MARKET_DATA_DEMAND),
      { wrapper: wrapperWith({ dm: fake.clientFor("b"), replica: null, groups: null }) },
    );
    expect(result.current).toEqual({ summaries: [], isLoading: false });
  });

  it("接上后：收件箱行变成 dm 摘要（有人发言后才出现）", async () => {
    const fake = createFakeDirectConversation({ a: "a", b: "b" });
    const { result } = renderHook(
      () => useSocialConversationSummaries({ userId: "b" }, ACTIVE_MARKET_DATA_DEMAND),
      { wrapper: wrapperWith({ dm: fake.clientFor("b"), replica: null, groups: null }) },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.summaries).toEqual([]);
    await fake.clientFor("a").conversations.send(fake.conversationId, {
      messageId: "01KS1G1A213400000000000001",
      body: "hi",
    });
    act(() => fake.deliver());
    await vi.waitFor(() =>
      expect(result.current.summaries).toMatchObject([
        { source: "dm", id: fake.conversationId, preview: "hi", unreadCount: 1, folder: "primary" },
      ]),
    );
  });
});

describe("dmConversationSummaryOf：静音按到期判", () => {
  it("到期前 notify = none，到期后回到 all（重新计入角标）", () => {
    const now = Date.parse("2026-11-09T00:00:00.000Z");
    const entry = {
      conversationId: "dm_x",
      kind: "dm" as const,
      peerId: "p",
      version: 1,
      lastSeq: 1,
      lastMessageId: "m",
      lastSenderId: "p",
      preview: "hi",
      lastMessageAt: new Date(now).toISOString(),
      lastMessageUnsent: false,
      readSeq: 0,
      unreadCount: 1,
      folder: "primary" as const,
      requestSignal: null,
      pinnedAt: null,
      mutedUntil: new Date(now + 3_600_000).toISOString(),
      hiddenAt: null,
      rev: 1,
    };
    expect(dmConversationSummaryOf(entry, now).notify).toBe("none");
    expect(dmConversationSummaryOf(entry, now + 3_600_000).notify).toBe("all");
  });

  it("按收件箱条目形状产出：activityAt 跟 lastMessageAt，私信恒 active、没有 @ 数", () => {
    const now = Date.parse("2026-11-09T00:00:00.000Z");
    const entry = {
      conversationId: "dm_x",
      kind: "dm" as const,
      peerId: "p",
      version: 1,
      lastSeq: 1,
      lastMessageId: "m",
      lastSenderId: "p",
      preview: "hi",
      lastMessageAt: new Date(now).toISOString(),
      lastMessageUnsent: false,
      readSeq: 0,
      unreadCount: 1,
      folder: "primary" as const,
      requestSignal: null,
      pinnedAt: null,
      mutedUntil: null,
      hiddenAt: null,
      rev: 1,
    };
    expect(dmConversationSummaryOf(entry, now)).toMatchObject({
      source: "dm",
      id: "dm_x",
      lastMessageAt: new Date(now).toISOString(),
      activityAt: new Date(now).toISOString(),
      unreadCount: 1,
      mentionCount: 0,
      notify: "all",
      state: "active",
    });
  });
});

describe("groupConversationSummaryOf：@ 数与限时静音（SIGLA-2293）", () => {
  const entry = {
    groupId: "grp_1",
    name: "BTC desk",
    role: "member" as const,
    visibility: "public" as const,
    joinedAt: "2026-11-10T00:00:00.000Z",
    archivedAt: null,
    notify: "mentions" as const,
    pinnedAt: null,
    reads: [{ channelId: "ch_1", readSeq: 1 }],
    lastReadAt: null,
    mutedUntil: null,
    mentions: [
      {
        channelId: "ch_1",
        seq: 2,
        messageId: "m2",
        senderId: "u2",
        kind: "mention" as const,
        preview: "@me",
        at: "2026-11-10T01:00:00.000Z",
      },
    ],
    lastMentionAt: "2026-11-10T01:00:00.000Z",
    version: 1,
    rev: 1,
  };

  it("@ 数 = 未读提及条数，排序键跟最后一次被 @", () => {
    const summary = groupConversationSummaryOf(entry, null, Date.parse("2026-11-10T02:00:00.000Z"));
    expect(summary).toMatchObject({
      mentionCount: 1,
      notify: "mentions",
      activityAt: "2026-11-10T01:00:00.000Z",
    });
  });

  it("静音期间 notify = none（不计角标），到期后恢复", () => {
    const muted = { ...entry, mutedUntil: "2026-11-10T03:00:00.000Z" };
    expect(
      groupConversationSummaryOf(muted, null, Date.parse("2026-11-10T02:00:00.000Z")).notify,
    ).toBe("none");
    expect(
      groupConversationSummaryOf(muted, null, Date.parse("2026-11-10T03:00:01.000Z")).notify,
    ).toBe("mentions");
  });

  it("归档群：条目仍进列表（state = archived），不计未读 / @ 数、不参与角标（SIGLA-2300）", () => {
    const head = {
      groupId: "grp_1",
      name: "BTC desk",
      visibility: "public" as const,
      archived: true,
      myRole: "member" as const,
      channels: [
        { channelId: "ch_1", audience: "members" as const, lastSeq: 9, lastMessageAt: null },
      ],
      latest: {
        channelId: "ch_1",
        seq: 9,
        senderId: "u2",
        preview: "hi",
        hasImage: false,
        at: "2026-11-17T00:00:00.000Z",
      },
    };
    const archived = {
      ...entry,
      archivedAt: "2026-11-18T00:00:00.000Z",
    };
    const summary = groupConversationSummaryOf(
      archived,
      head,
      Date.parse("2026-11-20T00:00:00.000Z"),
    );
    expect(summary).toMatchObject({
      source: "group",
      id: "grp_1",
      state: "archived",
      unreadCount: 0,
      mentionCount: 0,
    });
    expect(conversationBadgeCount([summary])).toBe(0);
  });

  it("群邀请：进 Requests 分区、state = invited，不计未读 / @ 数（SIGLA-2307）", () => {
    const invited = {
      ...entry,
      state: "invited" as const,
      invitedAt: "2026-11-12T00:00:00.000Z",
      invitedBy: "u9",
      invitationId: "inv_1",
    };
    const summary = groupConversationSummaryOf(
      invited,
      null,
      Date.parse("2026-11-12T01:00:00.000Z"),
    );
    expect(summary).toMatchObject({
      source: "group",
      id: "grp_1",
      state: "invited",
      folder: "requests",
      notify: "none",
      unreadCount: 0,
      mentionCount: 0,
      activityAt: "2026-11-12T00:00:00.000Z",
    });
    expect(conversationBadgeCount([summary])).toBe(0);
  });
});
