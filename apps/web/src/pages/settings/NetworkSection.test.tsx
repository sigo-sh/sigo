/**
 * PR 9 S9 — NetworkSection unit test。
 *
 * mock useSwitchNetwork：当前 mainnet，点击 testnet radio 触发 switchTo("testnet")。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { NetworkSection } from "./NetworkSection";

const switchTo = vi.fn();
let current: "mainnet" | "testnet" = "mainnet";

vi.mock("./useSwitchNetwork", () => ({
  useSwitchNetwork: () => ({ current, switchTo }),
}));

// Lingui source-text-as-id：空 catalog 下 <Trans> 回退到源文本本身（ADR-0020）。
beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

const renderWithI18n = (node: ReactNode) => render(<I18nProvider i18n={i18n}>{node}</I18nProvider>);

afterEach(() => {
  vi.clearAllMocks();
  current = "mainnet";
});

describe("NetworkSection", () => {
  it("默认渲染 mainnet 选中", () => {
    const { getByTestId } = renderWithI18n(<NetworkSection />);
    const mainnet = getByTestId("settings-network-option-mainnet");
    expect(mainnet.getAttribute("data-state")).toBe("checked");
  });

  it("点击 testnet → switchTo('testnet')", () => {
    const { getByTestId } = renderWithI18n(<NetworkSection />);
    const testnet = getByTestId("settings-network-option-testnet");
    fireEvent.click(testnet);
    expect(switchTo).toHaveBeenCalledWith("testnet");
  });

  it("currently == testnet 时 testnet 选中", () => {
    current = "testnet";
    const { getByTestId } = renderWithI18n(<NetworkSection />);
    const testnet = getByTestId("settings-network-option-testnet");
    expect(testnet.getAttribute("data-state")).toBe("checked");
  });
});
