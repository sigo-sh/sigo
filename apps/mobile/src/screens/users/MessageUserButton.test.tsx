// 个人页 Message（SIGLA-2135）：availability 说能发才出现；不能发（陌生人 / 屏蔽 / 自己 / 未登录）整件不出。
import { act, createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { socialRuntimeSlot } from "@sigla/social";
import { createTestSocialRuntime } from "@sigla/social/testing";
import {
  createTestUserRuntime,
  testUserProfile,
  TestUserRuntimeProvider,
} from "@sigla/users/testing";

import { MessageUserButton } from "./MessageUserButton";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  mode: "direct" as "direct" | "request" | "denied",
}));

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id?: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id ?? "");
  return { useLingui: () => ({ _: translate, t: translate, i18n: { _: translate } }) };
});
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("../../ui", () => ({
  Button: (props: Record<string, unknown> & { children?: React.ReactNode }) =>
    createElement("Button", props, createElement("Text", null, props.children)),
}));

// 真 hook 跑在假私信客户端上（ADR-0323 §5）：availability 端口回 mode。
const social = createTestSocialRuntime({
  dm: { http: { availability: () => Promise.resolve(mocks.mode) } },
});

// 真 `useDmSession` 跑在假资料会话上（本人 u1）。
const users = createTestUserRuntime({ profile: testUserProfile({ userId: "u1" }) });

async function render() {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider create={() => [bindRuntime(socialRuntimeSlot, social)]}>
          <TestUserRuntimeProvider runtime={users}>
            <MessageUserButton userId="u2" />
          </TestUserRuntimeProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 让 availability 查询落定
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return renderer.container;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.mode = "direct";
});

describe("MessageUserButton", () => {
  it("能私信：出按钮，点了进私信页", async () => {
    const container = await render();
    const button = container.queryAll((node) => node.props["testID"] === "public-user-message");
    expect(button).toHaveLength(1);
    act(() => (button[0]!.props["onPress"] as () => void)());
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/messages/[userId]",
      params: { userId: "u2" },
    });
  });

  it("不能私信：整件不出，不解释原因", async () => {
    mocks.mode = "denied";
    expect(
      (await render()).queryAll((node) => node.props["testID"] === "public-user-message"),
    ).toHaveLength(0);
  });
});
