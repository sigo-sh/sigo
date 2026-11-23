// 「新建群」表单（SIGLA-2289）：群名合规才可提交；建成交出群 ID，失败按拒绝码给说明。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { socialRuntimeSlot } from "@sigla/social";
import { createTestSocialRuntime, testGroupHttpFailure } from "@sigla/social/testing";

import { NewGroupForm } from "./NewGroupForm";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// 真 `useCreateGroup` 跑在假群聊传输上（ADR-0323 §5）：建群请求入参在 `create` 上断言，拒绝码用 `testGroupHttpFailure` 抛。
const mocks = vi.hoisted(() => ({
  create:
    vi.fn<
      (name: string, options?: unknown) => Promise<{ groupId: string; defaultChannelId: string }>
    >(),
}));

vi.mock("react-native", () => ({
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 390, height: 800, scale: 2, fontScale: 1 }),
}));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id?: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id ?? "");
  return { useLingui: () => ({ _: translate, t: translate, i18n: { _: translate } }) };
});
vi.mock("../../../ui", () => ({
  Button: (props: Record<string, unknown> & { children?: ReactNode }) =>
    createElement("Button", props, createElement("Text", null, props.children)),
  Field: (props: Record<string, unknown>) => createElement("Field", props),
  FieldError: (props: Record<string, unknown> & { children?: ReactNode }) =>
    createElement("FieldError", props, createElement("Text", null, props.children)),
  PillTabs: (props: Record<string, unknown>) => createElement("PillTabs", props),
  SettingsRow: (props: Record<string, unknown>) => createElement("SettingsRow", props),
  Toggle: (props: Record<string, unknown>) => createElement("Toggle", props),
  SheetHeader: (props: Record<string, unknown>) => createElement("SheetHeader", props),
  SheetScrollView: (props: Record<string, unknown> & { children?: ReactNode }) =>
    createElement("SheetScrollView", props, props.children),
  sheetBodyListMaxHeight: (height: number) => height + 1,
}));

function render(onCreated = vi.fn()) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(
              socialRuntimeSlot,
              createTestSocialRuntime({ groups: { http: { create: mocks.create } } }),
            ),
          ]}
        >
          <NewGroupForm onCreated={onCreated} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  return { container: renderer.container, onCreated };
}

const byTestID = (container: TestInstance, testID: string) =>
  container.queryAll((node) => node.props["testID"] === testID)[0];

async function typeAndCreate(container: TestInstance, name: string) {
  act(() =>
    (byTestID(container, "new-group-name")?.props["onChangeText"] as (t: string) => void)(name),
  );
  await act(async () => {
    (byTestID(container, "new-group-create")?.props["onPress"] as () => void)();
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

beforeEach(() => vi.clearAllMocks());

describe("NewGroupForm", () => {
  it("空群名不能提交", () => {
    const { container } = render();
    expect(byTestID(container, "new-group-create")?.props["disabled"]).toBe(true);
  });

  it("建成即交出群 ID", async () => {
    mocks.create.mockResolvedValue({
      groupId: "grp_01KS1G1A0000000000000000AA",
      defaultChannelId: "ch_default",
    });
    const { container, onCreated } = render();
    await typeAndCreate(container, "BTC desk");
    expect(mocks.create).toHaveBeenCalledWith("BTC desk", {
      visibility: "public",
      approvalRequired: false,
    });
    expect(onCreated).toHaveBeenCalledWith("grp_01KS1G1A0000000000000000AA");
  });

  it("没设用户名：给出设名说明，不交出群 ID", async () => {
    mocks.create.mockRejectedValue(testGroupHttpFailure(409, "USERNAME_REQUIRED"));
    const { container, onCreated } = render();
    await typeAndCreate(container, "BTC desk");
    expect(onCreated).not.toHaveBeenCalled();
    const texts = container
      .queryAll((node) => node.type === "Text")
      .map((node) => node.children.join(""));
    expect(texts).toContain("Set a username before creating a group.");
  });

  it("群名命中保护词（SIGLA-2304）：给出「名称不可用」，不交出群 ID", async () => {
    mocks.create.mockRejectedValue(testGroupHttpFailure(422, "PROTECTED_GROUP_NAME"));
    const { container, onCreated } = render();
    await typeAndCreate(container, "Sig1a official");
    expect(onCreated).not.toHaveBeenCalled();
    const texts = container
      .queryAll((node) => node.type === "Text")
      .map((node) => node.children.join(""));
    expect(texts).toContain("This name isn’t available.");
  });
});
