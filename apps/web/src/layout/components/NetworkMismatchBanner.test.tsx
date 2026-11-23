/**
 * NetworkMismatchBanner unit test。
 *
 * 回归点：运行时网络（useSwitchNetwork.current）与构建网络（env.appNetwork）不一致时
 * 必须挂告警条 + 一键切回构建网络；一致时不渲染。锁死「testnet 构建却静默读主网」的
 * 资金风险信号（见组件注释 / ADR 0002 §8）。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { NetworkMismatchBanner } from "./NetworkMismatchBanner";

const switchTo = vi.fn();
let current: "mainnet" | "testnet" = "mainnet";

// 构建网络锁定为 testnet；与 current 比对决定是否告警。
vi.mock("@/platform/shell/env", () => ({ appNetwork: "testnet" }));

vi.mock("@/pages/settings/useSwitchNetwork", () => ({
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

describe("NetworkMismatchBanner", () => {
  it("不一致（current=mainnet, build=testnet）→ 渲染告警条", () => {
    const { getByTestId } = renderWithI18n(<NetworkMismatchBanner />);
    expect(getByTestId("network-mismatch-banner")).toBeTruthy();
  });

  it("点击切换按钮 → switchTo(构建网络 testnet)", () => {
    const { getByTestId } = renderWithI18n(<NetworkMismatchBanner />);
    fireEvent.click(getByTestId("network-mismatch-switch"));
    expect(switchTo).toHaveBeenCalledWith("testnet");
  });

  it("一致（current=testnet, build=testnet）→ 不渲染", () => {
    current = "testnet";
    const { queryByTestId } = renderWithI18n(<NetworkMismatchBanner />);
    expect(queryByTestId("network-mismatch-banner")).toBeNull();
  });

  it("🔴 非 DEV 构建（网络已锁定）→ 即使不一致也不渲染（SIGLA-1398 包 E）", () => {
    vi.stubEnv("DEV", false);
    try {
      const { queryByTestId } = renderWithI18n(<NetworkMismatchBanner />);
      expect(queryByTestId("network-mismatch-banner")).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
