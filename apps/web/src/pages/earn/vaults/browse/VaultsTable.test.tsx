// @vitest-environment jsdom
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import type { Address } from "@sigla/shared-kernel";
import type { VaultDiscoveryItem } from "@sigla/vaults";

import {
  cleanup,
  fireEvent,
  render as renderWithI18n,
  screen,
} from "@/platform/i18n/renderWithI18n.fixture";

import { VaultsTable } from "./VaultsTable";

const initialViewportWidth = window.innerWidth;
const identity = { masterAddress: undefined as string | undefined };

/** 真 `useMasterAddress` 读 `TestAccountProvider` 摆的会话（`undefined` = 未连接）。 */
function render(ui: ReactElement) {
  return renderWithI18n(
    <TestAccountProvider account={(identity.masterAddress as Address | undefined) ?? null}>
      {ui}
    </TestAccountProvider>,
  );
}

window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  get matches() {
    const maxWidth = query.match(/\(max-width:\s*(\d+)px\)/)?.[1];
    return maxWidth !== undefined && window.innerWidth <= Number.parseInt(maxWidth, 10);
  },
  media: query,
  onchange: null,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  dispatchEvent: vi.fn(),
}));

const vault: VaultDiscoveryItem = {
  id: "vault-1",
  name: "Alpha Vault",
  symbol: "AV",
  kind: "user",
  status: "open",
  leader: "0x0000000000000000000000000000000000000001",
  aprPct: "12.5",
  tvlUsd: "1000",
  yourDepositUsd: "10",
  ageDays: 30,
  description: "",
  snapshot: { month: ["100", "110"] },
};

describe("VaultsTable", () => {
  afterEach(() => {
    cleanup();
    identity.masterAddress = undefined;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: initialViewportWidth,
    });
  });

  it("Leader 复用 ASCII 省略符，本人 master 大小写无关显示 You（含 Closed）", () => {
    identity.masterAddress = "0xabcdef01234567890123456789012345678900ab";
    render(
      <VaultsTable
        rows={[
          vault,
          {
            ...vault,
            id: "mine",
            name: "Mine",
            leader: "0xABCDEF01234567890123456789012345678900AB",
            status: "closed",
          },
        ]}
        range="month"
        sort={{ key: "tvl", direction: "desc" }}
        onSortChange={vi.fn()}
      />,
    );
    expect(screen.getByText("0x0000...0001")).toBeTruthy();
    expect(screen.getByText("You")).toBeTruthy();
    expect(screen.queryByText(/…/)).toBeNull();
  });

  it("exposes all seven columns as sort buttons and reports the clicked key", () => {
    const onSortChange = vi.fn();
    render(
      <VaultsTable
        rows={[vault]}
        range="month"
        sort={{ key: "tvl", direction: "desc" }}
        onSortChange={onSortChange}
      />,
    );

    expect(screen.getAllByRole("button")).toHaveLength(7);
    fireEvent.click(screen.getByRole("button", { name: "APR" }));
    expect(onSortChange).toHaveBeenCalledWith("apr");
  }, 15_000);

  it("marks the active column's direction icon and exposes aria-sort", () => {
    render(
      <VaultsTable
        rows={[vault]}
        range="month"
        sort={{ key: "tvl", direction: "desc" }}
        onSortChange={vi.fn()}
      />,
    );

    const tvlHeader = screen.getByRole("columnheader", { name: "TVL" });
    const aprHeader = screen.getByRole("columnheader", { name: "APR" });

    expect(tvlHeader.getAttribute("aria-sort")).toBe("descending");
    expect(tvlHeader.querySelector("svg")?.getAttribute("data-sort-direction")).toBe("desc");
    expect(aprHeader.getAttribute("aria-sort")).toBe("none");
    expect(aprHeader.querySelector("svg")?.getAttribute("data-sort-direction")).toBe("none");
  });

  it("offers all seven sort controls with one active direction icon on mobile", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 500 });
    const onSortChange = vi.fn();
    render(
      <VaultsTable
        rows={[vault]}
        range="month"
        sort={{ key: "tvl", direction: "desc" }}
        onSortChange={onSortChange}
      />,
    );

    const toolbar = screen.getByRole("toolbar", { name: "Sort vaults" });
    expect(toolbar.querySelectorAll("button")).toHaveLength(7);
    expect(toolbar.querySelectorAll('svg[data-sort-direction="desc"]')).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Snapshot" }));
    expect(onSortChange).toHaveBeenCalledWith("snapshot");
  });

  it("迷你图涨跌色按所选 range 自己的首尾变化判断，不借用 vault 固定的 APR（SIGLA-1295）", () => {
    // aprPct 固定为正，但所选 range（allTime）自己的序列是下跌——迷你图须显示跌色。
    const { container } = render(
      <VaultsTable
        rows={[{ ...vault, aprPct: "10", snapshot: { allTime: ["100", "50", "10"] } }]}
        range="allTime"
        sort={{ key: "tvl", direction: "desc" }}
        onSortChange={vi.fn()}
      />,
    );

    const sparkline = container.querySelector('svg[viewBox="0 0 88 30"]');
    expect(sparkline?.getAttribute("class")).toContain("text-short");
  });

  it("closed vault 名称后出 Closed 徽标，open vault 不出（SIGLA-1297）", () => {
    render(
      <VaultsTable
        rows={[
          { ...vault, id: "vault-closed", status: "closed" },
          { ...vault, id: "vault-open", status: "open" },
        ]}
        range="month"
        sort={{ key: "tvl", direction: "desc" }}
        onSortChange={vi.fn()}
      />,
    );

    const closedRow = screen.getByTestId("vault-row-vault-closed");
    const openRow = screen.getByTestId("vault-row-vault-open");
    expect(closedRow.textContent).toContain("Closed");
    expect(openRow.textContent).not.toContain("Closed");
  });
});
