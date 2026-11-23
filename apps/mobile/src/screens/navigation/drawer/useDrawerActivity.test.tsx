// 抽屉提醒的数据判定（SIGLA-2354）：待签名请求 + 未读通知，会话未读不参与。
// 真 `useSystemNotifications` 跑在假群聊传输上（ADR-0323 §5）；这里只验「取哪个字段、怎么合成红点」这一层。
import { act } from "react";
import { Text } from "react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { socialRuntimeSlot } from "@sigla/social";
import { createTestSocialRuntime } from "@sigla/social/testing";
import { createTestUserRuntime, TestUserRuntimeProvider } from "@sigla/users/testing";

import { useDrawerActivity } from "./useDrawerActivity";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  metadata: null as { userId: string } | null,
  requests: [] as readonly { status: string }[],
  unreadCount: 0,
  systemNotifications: vi.fn(),
}));

vi.mock("react-native", () => ({ Text: "Text" }));
vi.mock("../../../platform/users/userSessionAccess", () => ({
  userSessionMetadataOf: () => mocks.metadata,
}));
vi.mock("../../settings/account/sign-requests/useSignRequests", () => ({
  usePendingSignRequests: (metadata: unknown) => ({
    data: metadata === null ? undefined : mocks.requests,
  }),
}));

/** 把 hook 的返回值摊成文本节点，断言时不用再引任何测试库。 */
function Harness() {
  const activity = useDrawerActivity();
  return (
    <>
      <Text testID="pending">{String(activity.pendingSignRequests)}</Text>
      <Text testID="unread">{String(activity.unreadNotifications)}</Text>
      <Text testID="dot">{String(activity.hasActivity)}</Text>
    </>
  );
}

async function renderActivity() {
  const renderer = createRoot();
  // 真 `useUserSession` 读假资料会话（ready）；元数据由 `userSessionMetadataOf` 替身给。
  const users = createTestUserRuntime({ snapshot: { status: "ready" } });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(
              socialRuntimeSlot,
              createTestSocialRuntime({
                groups: {
                  http: {
                    systemNotifications: (cursor: string | null) => {
                      mocks.systemNotifications(cursor);
                      return Promise.resolve({
                        notifications: [],
                        unreadCount: mocks.unreadCount,
                        nextCursor: null,
                      });
                    },
                  },
                },
              }),
            ),
          ]}
        >
          <TestUserRuntimeProvider runtime={users}>
            <Harness />
          </TestUserRuntimeProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 等通知查询落定（假传输是微任务级回执）。
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  const text = (testID: string) =>
    renderer.container.queryAll((node) => node.props.testID === testID)[0]!.children[0];
  return { renderer, pending: text("pending"), unread: text("unread"), dot: text("dot") };
}

beforeEach(() => {
  mocks.metadata = { userId: "user-1" };
  mocks.requests = [];
  mocks.unreadCount = 0;
  mocks.systemNotifications.mockClear();
});

describe("useDrawerActivity", () => {
  it("两处都 0：没有活动（会话未读不在这条判定里）", async () => {
    const { renderer, pending, unread, dot } = await renderActivity();

    expect([pending, unread, dot]).toEqual(["0", "0", "false"]);
    await act(async () => renderer.unmount());
  });

  it("只有未读通知：通知数为真值，红点亮", async () => {
    mocks.unreadCount = 3;
    const { renderer, pending, unread, dot } = await renderActivity();

    expect([pending, unread, dot]).toEqual(["0", "3", "true"]);
    await act(async () => renderer.unmount());
  });

  it("只有待签名请求：横幅数量为真值，红点亮", async () => {
    mocks.requests = [{ status: "pending" }, { status: "pending" }];
    const { renderer, pending, unread, dot } = await renderActivity();

    expect([pending, unread, dot]).toEqual(["2", "0", "true"]);
    await act(async () => renderer.unmount());
  });

  it("列表里的非 pending 条目不计数", async () => {
    mocks.requests = [{ status: "pending" }, { status: "approved" }, { status: "rejected" }];
    const { renderer, pending } = await renderActivity();

    expect(pending).toBe("1");
    await act(async () => renderer.unmount());
  });

  it("没有 users 会话：connectors 不订阅、两处恒 0", async () => {
    mocks.metadata = null;
    mocks.unreadCount = 5;
    mocks.requests = [{ status: "pending" }];
    const { renderer, pending, unread, dot } = await renderActivity();

    expect([pending, unread, dot]).toEqual(["0", "0", "false"]);
    expect(mocks.systemNotifications).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
});
