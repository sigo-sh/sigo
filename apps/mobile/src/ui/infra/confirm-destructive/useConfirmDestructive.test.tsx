// 破坏性动作确认（SIGLA-1680，稿 `mobile-bot-sheet-delete`）：iOS 系统 action sheet（说明 + 红色确认 + 独立 Cancel），
// Android 退化系统 Alert。只有点了确认才回调。
import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useConfirmDestructive } from "./useConfirmDestructive";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  platform: { OS: "ios" as "ios" | "android" },
  showActionSheetWithOptions: vi.fn(),
  alert: vi.fn(),
}));

vi.mock("react-native", () => ({
  Platform: mocks.platform,
  ActionSheetIOS: { showActionSheetWithOptions: mocks.showActionSheetWithOptions },
  Alert: { alert: mocks.alert },
}));
vi.mock("../../../platform/theme/themeState", () => ({ useResolvedTheme: () => "dark" }));
vi.mock("@lingui/react", () => {
  const translate = (d: string | { id: string; message?: string }) =>
    typeof d === "string" ? d : (d.message ?? d.id);
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});

function Probe() {
  return createElement("Probe", { confirm: useConfirmDestructive() });
}

let renderer: ReturnType<typeof createRoot>;

function mount() {
  renderer = createRoot();
  act(() => renderer.render(<Probe />));
}

function confirm(request: Parameters<ReturnType<typeof useConfirmDestructive>>[0]) {
  const [probe] = renderer.container.queryAll((node) => node.type === "Probe");
  (probe!.props["confirm"] as ReturnType<typeof useConfirmDestructive>)(request);
}

const REQUEST = {
  message: "Delete “Alpha”? This can’t be undone.",
  confirmLabel: "Delete bot",
};

beforeEach(() => {
  mocks.showActionSheetWithOptions.mockReset();
  mocks.alert.mockReset();
});

describe("useConfirmDestructive · iOS", () => {
  beforeEach(() => {
    mocks.platform.OS = "ios";
  });

  it("弹系统 action sheet：说明 + 红色确认 + 独立 Cancel，跟随 App 主题", () => {
    mount();
    confirm({ ...REQUEST, onConfirm: vi.fn() });
    expect(mocks.showActionSheetWithOptions).toHaveBeenCalledWith(
      {
        message: REQUEST.message,
        options: ["Delete bot", "Cancel"],
        destructiveButtonIndex: 0,
        cancelButtonIndex: 1,
        userInterfaceStyle: "dark",
      },
      expect.any(Function),
    );
  });

  it("只有点确认才回调，Cancel 不回调", () => {
    mount();
    const onConfirm = vi.fn();
    confirm({ ...REQUEST, onConfirm });
    const pick = mocks.showActionSheetWithOptions.mock.calls[0]![1] as (index: number) => void;
    pick(1);
    expect(onConfirm).not.toHaveBeenCalled();
    pick(0);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("可选标题（重置云电脑）：iOS 走 action sheet 的 title", () => {
    mount();
    confirm({ ...REQUEST, title: "Reset your computer?", onConfirm: vi.fn() });
    expect(mocks.showActionSheetWithOptions).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Reset your computer?", message: REQUEST.message }),
      expect.any(Function),
    );
  });
});

describe("useConfirmDestructive · 第二个破坏性选项（SIGLA-2190 删 Bot 时一起停止策略）", () => {
  const alternative = { label: "Delete bot and stop strategies", onPress: vi.fn() };

  it("iOS：两个红色选项在前、Cancel 在后；点哪个回哪个", () => {
    mocks.platform.OS = "ios";
    mount();
    const onConfirm = vi.fn();
    alternative.onPress.mockReset();
    confirm({ ...REQUEST, onConfirm, alternative });
    expect(mocks.showActionSheetWithOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        options: ["Delete bot", "Delete bot and stop strategies", "Cancel"],
        destructiveButtonIndex: [0, 1],
        cancelButtonIndex: 2,
      }),
      expect.any(Function),
    );
    const pick = mocks.showActionSheetWithOptions.mock.calls[0]![1] as (index: number) => void;
    pick(1);
    expect(alternative.onPress).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    pick(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("Android：Alert 三个键，两个都是 destructive", () => {
    mocks.platform.OS = "android";
    mount();
    const onConfirm = vi.fn();
    confirm({ ...REQUEST, onConfirm, alternative });
    expect(mocks.alert).toHaveBeenCalledWith("Delete bot", REQUEST.message, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete bot", style: "destructive", onPress: onConfirm },
      {
        text: "Delete bot and stop strategies",
        style: "destructive",
        onPress: alternative.onPress,
      },
    ]);
  });
});

describe("useConfirmDestructive · Android", () => {
  beforeEach(() => {
    mocks.platform.OS = "android";
  });

  it("退化系统 Alert：确认键 destructive，Cancel 键 cancel", () => {
    mount();
    const onConfirm = vi.fn();
    confirm({ ...REQUEST, onConfirm });
    expect(mocks.alert).toHaveBeenCalledWith("Delete bot", REQUEST.message, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete bot", style: "destructive", onPress: onConfirm },
    ]);
  });
});
