// 钱包头（SIGLA-1455）：Account 顶栏。ADR-0286 §4（2026-11-19 修订）起与 Trade 同形——不放抽屉触发件、
// 不挂原生导航栏，只在安全区下挂 `sub` 槽。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { WalletTopBar } from "./WalletTopBar";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ View: "View" }));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) =>
    createElement("SafeAreaView", null, children),
}));

function byTestId(root: TestInstance, testID: string): TestInstance | undefined {
  return root.queryAll((node) => node.props.testID === testID)[0];
}

async function renderBar(sub?: ReactNode) {
  const renderer = createRoot();
  await act(async () => renderer.render(<WalletTopBar sub={sub} />));
  return renderer;
}

describe("WalletTopBar", () => {
  it("不放抽屉触发件，也不挂扫码 / 铃铛 / 齿轮（ADR-0286 §4：入口只在 Chats 首页与左缘手势）", async () => {
    const renderer = await renderBar(createElement("SubTabs"));

    for (const testID of [
      "drawer-trigger-portfolio",
      "wallet-scan",
      "wallet-notifications",
      "wallet-preferences",
    ]) {
      expect(byTestId(renderer.container, testID)).toBeUndefined();
    }
    await act(async () => renderer.unmount());
  });

  it("sub 槽挂在安全区之下", async () => {
    const renderer = await renderBar(createElement("SubTabs"));

    const safeArea = renderer.container.queryAll((n) => n.type === "SafeAreaView")[0]!;
    expect(safeArea.queryAll((n) => n.type === "SubTabs")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });
});
