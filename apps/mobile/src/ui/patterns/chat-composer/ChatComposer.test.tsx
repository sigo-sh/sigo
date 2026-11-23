// 聊天输入栏 `ChatComposer`：读屏名取 placeholder、发送 / 停止二态、空白草稿禁发送、浮起胶囊 + 安全区底距。
// 宿主恒为 sheet 外。
import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ChatComposer } from "./ChatComposer";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// 平台假件：默认 iOS 18（无玻璃，现行 bg-float 胶囊）；玻璃用例切到 iOS 27。
const platformMock = vi.hoisted(() => ({ OS: "ios", Version: "18.4" }));
afterEach(() => {
  platformMock.Version = "18.4";
});

vi.mock("react-native", () => ({
  Platform: platformMock,
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../primitives/glass-backdrop/GlassBackdrop", () => ({
  GlassBackdrop: "GlassBackdrop",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 34, left: 0 }),
}));
vi.mock("../../../platform/theme/useThemeElevation", () => ({
  useThemeElevation: () => ({ control: "c", overlay: "overlay-shadow", modal: "none" }),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => new Proxy({}, { get: () => "#000000" }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));

function render(node: ReactElement) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function byTestID(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

const base = {
  placeholder: "Message your bot",
  sendLabel: "Send",
  stopLabel: "Stop",
  testID: "composer",
  onChangeText: vi.fn(),
};

describe("ChatComposer", () => {
  it("placeholder 兼读屏名；本体多行", async () => {
    const renderer = render(
      <ChatComposer {...base} value="" busy={false} ready onSend={vi.fn()} onStop={vi.fn()} />,
    );
    const input = renderer.container.queryAll((element) => element.type === "TextInput")[0];
    expect(input?.props.accessibilityLabel).toBe("Message your bot");
    expect(input?.props.multiline).toBe(true);
    expect(input?.props.className).toContain("text-title");
    expect(input?.props.className).toContain("font-normal");
    await act(async () => renderer.unmount());
  });

  it("空白草稿 / 未连上禁发送；有字可发；进行中换成停止", async () => {
    const onSend = vi.fn();
    const onStop = vi.fn();
    const blank = render(
      <ChatComposer {...base} value="  " busy={false} ready onSend={onSend} onStop={onStop} />,
    );
    expect(byTestID(blank.container, "composer-send")?.props.disabled).toBe(true);
    await act(async () => blank.unmount());

    const ready = render(
      <ChatComposer {...base} value="hi" busy={false} ready onSend={onSend} onStop={onStop} />,
    );
    const send = byTestID(ready.container, "composer-send");
    expect(send?.props.disabled).toBe(false);
    expect(byTestID(ready.container, "composer-stop")).toBeUndefined();
    await act(async () => ready.unmount());

    // 未连上：有字也禁发送（否则点了被调用方静默吞掉）
    const offline = render(
      <ChatComposer
        {...base}
        value="hi"
        busy={false}
        ready={false}
        onSend={onSend}
        onStop={onStop}
      />,
    );
    expect(byTestID(offline.container, "composer-send")?.props.disabled).toBe(true);
    await act(async () => offline.unmount());

    const busy = render(
      <ChatComposer {...base} value="hi" busy ready onSend={onSend} onStop={onStop} />,
    );
    expect(byTestID(busy.container, "composer-send")).toBeUndefined();
    const stop = byTestID(busy.container, "composer-stop");
    expect(stop?.props.accessibilityLabel).toBe("Stop");
    expect(stop?.queryAll((element) => element.type === "Text")).toEqual([]);
    act(() => (stop?.props.onPress as () => void)());
    expect(onStop).toHaveBeenCalledOnce();
    await act(async () => busy.unmount());
  });

  it("锁住（托管额度耗尽）：输入框不可编辑、有字也禁发送，占位即调用方给的说明", async () => {
    const onSend = vi.fn();
    const renderer = render(
      <ChatComposer
        {...base}
        placeholder="Chat resumes at 08:00"
        value="hi"
        busy={false}
        ready
        locked
        onSend={onSend}
        onStop={vi.fn()}
      />,
    );
    const input = renderer.container.queryAll((element) => element.type === "TextInput")[0];
    expect(input?.props.editable).toBe(false);
    // 草稿留在调用方、锁住期间不显示：占位（何时恢复）才看得见
    expect(input?.props.value).toBe("");
    expect(input?.props.placeholder).toBe("Chat resumes at 08:00");
    expect(byTestID(renderer.container, "composer-send")?.props.disabled).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("发送键读屏名取 sendLabel；外层自带底部安全区", async () => {
    const renderer = render(
      <ChatComposer {...base} value="hi" busy={false} ready onSend={vi.fn()} onStop={vi.fn()} />,
    );
    expect(byTestID(renderer.container, "composer-send")?.props.accessibilityLabel).toBe("Send");
    const root = byTestID(renderer.container, "composer");
    expect((root?.props.style as { paddingBottom: number }).paddingBottom).toBe(34);
    await act(async () => renderer.unmount());
  });

  it("inline：嵌在内容流里，不带底部安全区与渐隐", async () => {
    const renderer = render(
      <ChatComposer
        {...base}
        placement="inline"
        value="hi"
        busy={false}
        ready
        onSend={vi.fn()}
        onStop={vi.fn()}
      />,
    );
    const root = byTestID(renderer.container, "composer");
    expect(root?.props.style).toBeUndefined();
    expect(byTestID(renderer.container, "composer-send")).toBeDefined();
    await act(async () => renderer.unmount());
  });

  it("附件 chip：名字 + 大小 + 提示；移除与附件键各自回调", async () => {
    const onRemove = vi.fn();
    const onPress = vi.fn();
    const renderer = render(
      <ChatComposer
        {...base}
        value=""
        busy={false}
        ready
        attachment={{
          fileName: "positions.csv",
          detail: "18 KB",
          note: "Your bot reads uploaded files.",
          onRemove,
        }}
        onPickUpload={{ label: "Upload a file", onPress }}
        onSend={vi.fn()}
        onStop={vi.fn()}
      />,
    );
    const text = (testID: string) =>
      renderer.container
        .queryAll((element) => element.props.testID === testID)
        .map((element) => element.children.join(""))
        .join("");
    expect(text("composer-upload-name")).toBe("positions.csv");
    expect(text("composer-upload-detail")).toBe("18 KB");
    expect(text("composer-upload-note")).toBe("Your bot reads uploaded files.");
    const chip = byTestID(renderer.container, "composer-upload-chip");
    expect(chip?.props.className).not.toContain("border-short");

    act(() =>
      (byTestID(renderer.container, "composer-upload-remove")?.props.onPress as () => void)(),
    );
    expect(onRemove).toHaveBeenCalledOnce();
    const pick = byTestID(renderer.container, "composer-upload-pick");
    expect(pick?.props.accessibilityLabel).toBe("Upload a file");
    act(() => (pick?.props.onPress as () => void)());
    expect(onPress).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("附件超限 / 失败：chip 描红、提示换 short 色", async () => {
    const renderer = render(
      <ChatComposer
        {...base}
        value=""
        busy={false}
        ready
        attachment={{
          fileName: "recording.mov",
          detail: "42 MB",
          note: "Too large to upload. Files can be up to 25 MB.",
          invalid: true,
          onRemove: vi.fn(),
        }}
        onPickUpload={{ label: "Upload a file", onPress: vi.fn() }}
        onSend={vi.fn()}
        onStop={vi.fn()}
      />,
    );
    expect(byTestID(renderer.container, "composer-upload-chip")?.props.className).toContain(
      "border-short",
    );
    expect(byTestID(renderer.container, "composer-upload-note")?.props.className).toContain(
      "text-short",
    );
    await act(async () => renderer.unmount());
  });

  it("没有附件键（不传 onPickUpload）：不渲染附件入口", async () => {
    const renderer = render(
      <ChatComposer {...base} value="" busy={false} ready onSend={vi.fn()} onStop={vi.fn()} />,
    );
    expect(byTestID(renderer.container, "composer-upload-pick")).toBeUndefined();
    expect(byTestID(renderer.container, "composer-upload")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("iOS < 26：胶囊是 bg-float 实色 + overlay 阴影，无玻璃", async () => {
    const renderer = render(
      <ChatComposer {...base} value="" busy={false} ready onSend={vi.fn()} onStop={vi.fn()} />,
    );
    const pill = byTestID(renderer.container, "composer-pill");
    expect(pill?.props.className).toContain("bg-float");
    expect(pill?.props.style).toEqual({ boxShadow: "overlay-shadow" });
    expect(renderer.container.queryAll((element) => element.type === "GlassBackdrop")).toHaveLength(
      0,
    );
    await act(async () => renderer.unmount());
  });

  it("iOS 26+：胶囊由 Liquid Glass 承担，去掉 bg-float 与自绘阴影（ADR-0203 决策 7）", async () => {
    platformMock.Version = "27.0";
    const renderer = render(
      <ChatComposer {...base} value="" busy={false} ready onSend={vi.fn()} onStop={vi.fn()} />,
    );
    const pill = byTestID(renderer.container, "composer-pill");
    expect(pill?.props.className).not.toContain("bg-float");
    expect(pill?.props.style).toBeUndefined();
    const glass = renderer.container.queryAll((element) => element.type === "GlassBackdrop");
    expect(glass).toHaveLength(1);
    // 多行长高后胶囊仍是 24 圆角（不是 h/2），玻璃形状跟着容器走
    expect(glass[0]?.props.shape).toEqual({ cornerRadius: 24 });
    await act(async () => renderer.unmount());
  });
});
