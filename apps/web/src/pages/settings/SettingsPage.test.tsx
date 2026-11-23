/**
 * SettingsPage —— 分组导航 / 搜索 / DEV 网络切换（SIGLA-1919）。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { SettingsPage } from "./SettingsPage";

const route = vi.hoisted(() => ({ section: "trading" }));

vi.mock("@/account", () => ({
  BuilderFeeSection: () => <div data-testid="builder-fee-block" />,
  FavoriteSyncTools: () => <div data-testid="favorite-sync-tools" />,
  WalletSection: () => <div data-testid="wallet-block" />,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: { children: ReactNode; "data-testid"?: string }) => (
    <a data-testid={props["data-testid"]}>{children}</a>
  ),
  useParams: () => ({ locale: "en-US", section: route.section }),
  useLocation: () => "",
}));
vi.mock("@/layout/components/LangSwitch", () => ({ LangSwitch: () => null }));
vi.mock("@/platform/theme/ThemePreferenceToggle", () => ({ ThemePreferenceToggle: () => null }));
vi.mock("@/platform/auth", () => ({
  useHyperliquidAuth: () => ({ state: { kind: "SignedOut" } }),
}));
vi.mock("@/platform/auth/paired-phone/usePhoneSignPending", () => ({
  usePhoneSignPending: () => null,
}));
vi.mock("@sigla/trade-settings", () => ({
  setConfirmBeforeOrder: () => {},
  setHideBalances: () => {},
  useConfirmBeforeOrder: () => true,
  useHideBalances: () => false,
}));
vi.mock("@sigla/trade-settings/web", () => ({
  ColorPreferenceField: () => null,
  NotificationSettingsField: () => null,
  NumberFormatField: () => null,
}));
vi.mock("./DevicesSection", () => ({ DevicesSection: () => null }));
vi.mock("./ProfileEntryControl", () => ({ ProfileEntryControl: () => null }));
vi.mock("./NetworkSection", () => ({
  NetworkSection: () => <div data-testid="network-section" />,
}));

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});
afterEach(() => vi.unstubAllEnvs());

const renderPage = (node: ReactNode) => render(<I18nProvider i18n={i18n}>{node}</I18nProvider>);

describe("SettingsPage 网络切换", () => {
  it("DEV 构建：Trading 组渲染 NetworkSection", () => {
    route.section = "trading";
    const { queryByTestId } = renderPage(<SettingsPage />);
    expect(queryByTestId("network-section")).not.toBeNull();
  });

  it("🔴 非 DEV 构建：不渲染 NetworkSection", () => {
    route.section = "trading";
    vi.stubEnv("DEV", false);
    const { queryByTestId } = renderPage(<SettingsPage />);
    expect(queryByTestId("network-section")).toBeNull();
  });
});

describe("SettingsPage 分组与搜索", () => {
  it("Account 组保留收藏同步入口", () => {
    route.section = "account";
    const { queryByTestId } = renderPage(<SettingsPage />);
    expect(queryByTestId("favorite-sync-tools")).not.toBeNull();
  });

  it("只渲染当前分组的条目，导航项齐全", () => {
    route.section = "trading";
    const { queryByTestId } = renderPage(<SettingsPage />);
    expect(queryByTestId("settings-builder-fee")).not.toBeNull();
    expect(queryByTestId("settings-wallet")).toBeNull();
    for (const id of ["account", "devices", "security", "general", "agent", "trading"])
      expect(queryByTestId(`settings-nav-${id}`)).not.toBeNull();
  });

  it("搜索跨分组按 label / description 命中，清空恢复", () => {
    route.section = "trading";
    const { getByTestId, queryByTestId } = renderPage(<SettingsPage />);
    fireEvent.change(getByTestId("settings-search"), { target: { value: "hide" } });
    expect(queryByTestId("settings-hide-balances")).not.toBeNull();
    expect(queryByTestId("settings-builder-fee")).toBeNull();
    fireEvent.change(getByTestId("settings-search"), { target: { value: "zzzz" } });
    expect(queryByTestId("settings-search-empty")).not.toBeNull();
    fireEvent.change(getByTestId("settings-search"), { target: { value: "" } });
    expect(queryByTestId("settings-builder-fee")).not.toBeNull();
  });
});
