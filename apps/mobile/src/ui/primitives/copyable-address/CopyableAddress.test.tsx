import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { useLongPressCopyAddress } from "../../infra/use-long-press-copy-address/useLongPressCopyAddress";
import { CopyableAddress } from "./CopyableAddress";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  setStringAsync: vi.fn<(value: string) => Promise<boolean>>(),
  notify: vi.fn(),
}));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-clipboard", () => ({ setStringAsync: mocks.setStringAsync }));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#ACCENT", text3: "#TEXT3" }),
}));
vi.mock("@lingui/react", () => {
  const translate = (
    d: string | { id: string; message?: string; values?: Record<string, string> },
  ) =>
    typeof d === "string"
      ? d
      : (d.message ?? d.id).replace(/\{(\w+)\}/g, (_, key: string) => d.values?.[key] ?? "");
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});

// 全小写输入；EIP-55 checksum 形态取自 viem `getAddress`。
const LOWER = "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed" as Address;
const CHECKSUM = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

function textOf(node: TestInstance): string {
  return node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
}

beforeEach(() => {
  mocks.setStringAsync.mockReset().mockResolvedValue(true);
  mocks.notify.mockReset();
});

describe("CopyableAddress", () => {
  it("显示并复制 checksum 地址；复制后地址原位保留，勾号 + accent", async () => {
    const renderer = createRoot();
    await act(async () => renderer.render(<CopyableAddress address={LOWER} testID="addr" />));
    const row = () => renderer.container.queryAll((n) => n.props.testID === "addr")[0]!;
    const icon = () => renderer.container.queryAll((n) => n.type === "Ionicons")[0]!;

    expect(textOf(row())).toBe(CHECKSUM);
    expect(row().props.accessibilityLabel).toBe("Copy address");
    expect(icon().props.name).toBe("copy-outline");

    await act(async () => row().props.onPress());
    expect(mocks.setStringAsync).toHaveBeenCalledWith(CHECKSUM);
    expect(textOf(row())).toBe(CHECKSUM);
    expect(row().props.accessibilityLabel).toBe("Address copied");
    expect(icon().props).toMatchObject({ name: "checkmark", color: "#ACCENT" });
    await act(async () => renderer.unmount());
  });
});

describe("useLongPressCopyAddress", () => {
  function Probe() {
    return createElement("LongPressProbe", useLongPressCopyAddress(LOWER));
  }

  it("长按复制 checksum 地址并立即弹带短地址的 toast（sheet 开着也显示）", async () => {
    const renderer = createRoot();
    await act(async () => renderer.render(<Probe />));
    const api = renderer.container.queryAll((n) => n.type === "LongPressProbe")[0]!
      .props as ReturnType<typeof useLongPressCopyAddress>;

    expect(api.accessibilityHint).toBe("Long press to copy address");
    await act(async () => api.onLongPress());
    expect(mocks.setStringAsync).toHaveBeenCalledWith(CHECKSUM);
    expect(mocks.notify).toHaveBeenCalledWith("Address copied: 0x5aAe…eAed", "success", {
      whileSheetOpen: "show",
    });
    await act(async () => renderer.unmount());
  });
});
