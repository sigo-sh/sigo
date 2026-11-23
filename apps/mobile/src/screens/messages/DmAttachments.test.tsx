// 私信图片查看器（SIGLA-2150）：底色按稿不透明（2148 修稿），不能再透出底层会话。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { socialRuntimeSlot, type DmAttachmentItem } from "@sigla/social";
import { createTestSocialRuntime } from "@sigla/social/testing";

import { DmAttachments } from "./DmAttachments";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
    visible === true ? createElement("Modal", null, children) : null,
}));
vi.mock("expo-image", () => ({ Image: "Image" }));
vi.mock("@lingui/react", () => {
  const translate = (message: string | readonly string[]) =>
    typeof message === "string" ? message : (message[0] ?? "");
  return { useLingui: () => ({ t: translate, _: translate, i18n: { _: translate } }) };
});
vi.mock("../../platform/social/dmPhotoSave", () => ({
  saveDmPhotoToLibrary: () => Promise.resolve("saved"),
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ onFill: "#fff", long: "#0f0", foreground: "#fff" }),
}));
vi.mock("../../ui", () => ({
  Button: (props: Record<string, unknown> & { children?: ReactNode }) =>
    createElement("Button", props, props.children),
  Icon: "Icon",
  Spinner: "Spinner",
}));

const ATTACHMENT: DmAttachmentItem = {
  position: 0,
  mime: "image/jpeg",
  width: 1,
  height: 1,
  localUri: "file:///tmp/photo.jpg",
};

async function render(): Promise<Root> {
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            // 真 `useDmMediaSource`：附件带本地 uri 即就绪，不经传输。
            bindRuntime(socialRuntimeSlot, createTestSocialRuntime({ dm: {} })),
          ]}
        >
          <DmAttachments conversationId="dm_1" messageId="m1" attachments={[ATTACHMENT]} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  return renderer;
}

function byTestID(container: TestInstance, testID: string) {
  return container.queryAll((node) => node.props["testID"] === testID);
}

describe("DmAttachments · 全屏查看器", () => {
  it("查看器底色不透明（bg-black），保存键在", async () => {
    const renderer = await render();
    const [tile] = byTestID(renderer.container, "dm-attachment-0");
    await act(async () => (tile?.props["onPress"] as () => void)());
    const backdrops = renderer.container.queryAll(
      (node) =>
        node.type === "View" &&
        typeof node.props["className"] === "string" &&
        (node.props["className"] as string).split(" ").includes("bg-black"),
    );
    expect(backdrops).not.toHaveLength(0);
    expect(
      renderer.container.queryAll(
        (node) =>
          typeof node.props["className"] === "string" &&
          (node.props["className"] as string).includes("bg-black/85"),
      ),
    ).toHaveLength(0);
    expect(byTestID(renderer.container, "dm-image-save")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });
});
