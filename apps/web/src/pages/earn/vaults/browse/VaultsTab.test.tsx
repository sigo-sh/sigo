// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import {
  bindVaultsPreferenceStorage,
  vaultsRuntimeSlot,
  type VaultDiscoveryItem,
} from "@sigla/vaults";
import {
  createTestVaultsRuntime,
  VAULT_FILTER_STORAGE_KEY,
  VAULT_SORT_STORAGE_KEY,
  type TestVaultsRuntime,
} from "@sigla/vaults/testing";

import {
  cleanup,
  fireEvent,
  render as renderWithI18n,
  screen,
} from "@/platform/i18n/renderWithI18n.fixture";
import { webVaultsPreferenceStorage } from "@/platform/vaults/webVaultsPreferenceStorage";

import { VaultsTab } from "./VaultsTab";

window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  dispatchEvent: vi.fn(),
}));

/** 真 `useVaultDiscovery` 跑在 fake runtime 上（stats-data 行由领域条目换出）；访客身份。 */
function render(runtime: TestVaultsRuntime) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider create={() => [bindRuntime(vaultsRuntimeSlot, runtime)]}>
        <TestAccountProvider account={null}>
          <VaultsTab />
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  return renderWithI18n(ui);
}

function vault(
  id: string,
  kind: VaultDiscoveryItem["kind"],
  aprPct: string,
  tvlUsd: string,
): VaultDiscoveryItem {
  return {
    id,
    name: id,
    symbol: id.slice(0, 2),
    kind,
    status: "open",
    leader: `0x${id.padEnd(40, "0")}`,
    aprPct,
    tvlUsd,
    yourDepositUsd: "0",
    ageDays: 30,
    description: "",
    snapshot: { month: ["100", "110"] },
  };
}

const discoveryItems: readonly VaultDiscoveryItem[] = [
  // mapper 按名称推导 kind：protocol vault 用 HLP 的名字。
  vault("Hyperliquidity Provider (HLP)", "protocol", "0.66", "1000"),
  vault("Dorime", "user", "-5.83", "1"),
  ...Array.from({ length: 10 }, (_, index) =>
    vault(`User ${index}`, "user", String(index), String(100 + index)),
  ),
];

describe("VaultsTab", () => {
  beforeEach(() => {
    localStorage.clear();
    bindVaultsPreferenceStorage(webVaultsPreferenceStorage);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("列表挂载读回排序和过滤，详情返回后仍保留", async () => {
    localStorage.setItem(VAULT_SORT_STORAGE_KEY, '{"key":"apr","direction":"asc"}');
    localStorage.setItem(VAULT_FILTER_STORAGE_KEY, '["closed","others"]');
    const runtime = createTestVaultsRuntime({
      discovery: [
        vault("Other", "user", "10", "10"),
        { ...vault("Closed Vault", "user", "1", "1"), status: "closed" },
      ],
    });
    const list = render(runtime);
    expect(await screen.findByText("Closed Vault")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Others, Closed" })).toBeTruthy();
    expect(screen.getAllByRole("columnheader", { name: "APR" })[0]?.getAttribute("aria-sort")).toBe(
      "ascending",
    );

    list.unmount();
    render(runtime);
    expect(await screen.findByRole("button", { name: "Others, Closed" })).toBeTruthy();
    expect(screen.getAllByRole("columnheader", { name: "APR" })[0]?.getAttribute("aria-sort")).toBe(
      "ascending",
    );
  });

  it("shares sort state across Protocol and User tables and sorts the full user dataset before pagination", async () => {
    render(createTestVaultsRuntime({ discovery: discoveryItems }));

    expect(await screen.findByText("User 9")).toBeTruthy();
    expect(screen.queryByText("Dorime")).toBeNull();

    const aprHeaders = screen.getAllByRole("columnheader", { name: "APR" });
    const [protocolAprButton, userAprButton] = screen.getAllByRole("button", { name: "APR" });
    if (!protocolAprButton || !userAprButton) throw new Error("Expected both APR sort buttons");
    fireEvent.click(protocolAprButton);

    expect(screen.getByText("Dorime")).toBeTruthy();
    for (const header of aprHeaders) {
      expect(header.getAttribute("aria-sort")).toBe("ascending");
    }

    fireEvent.click(userAprButton);
    for (const header of aprHeaders) {
      expect(header.getAttribute("aria-sort")).toBe("descending");
    }
  }, 15_000);

  it("keeps Protocol and User sections visible with a table-level empty row", async () => {
    render(createTestVaultsRuntime({ discovery: [] }));

    expect(await screen.findByRole("heading", { name: "Protocol Vaults" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "User Vaults" })).toBeTruthy();
    expect(screen.getAllByText("No vaults")).toHaveLength(2);
    expect(screen.queryByText("No vaults found")).toBeNull();
  });

  it("offers exactly 5, 10, 25, and 50 rows per page and resets to the first page", async () => {
    render(createTestVaultsRuntime({ discovery: discoveryItems }));

    const pageSize = await screen.findByRole("combobox", { name: "Rows per page" });
    expect(Array.from(pageSize.querySelectorAll("option"), (option) => option.textContent)).toEqual(
      ["5", "10", "25", "50"],
    );
    expect(screen.getByText(/1-10/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText(/11-11/)).toBeTruthy();

    fireEvent.change(pageSize, { target: { value: "5" } });
    expect(screen.getByText(/1-5/)).toBeTruthy();
  });

  it("discovery loading 时只渲染骨架，不渲染 vault 列表或 Total TVL", () => {
    render(createTestVaultsRuntime({ discovery: "pending" }));

    expect(screen.getByTestId("vaults-loading")).toBeTruthy();
    expect(screen.queryByText("Total Value Locked")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Protocol Vaults" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "User Vaults" })).toBeNull();
  });

  it("discovery 失败时只渲染错误与重试，不渲染 fallback、vault 列表或 Total TVL", async () => {
    const runtime = createTestVaultsRuntime({ discovery: new Error("stats-data unavailable") });
    const listVaultStats = vi.spyOn(runtime.stats, "listVaultStats");

    render(runtime);

    expect(await screen.findByText("Vault data unavailable")).toBeTruthy();
    expect(listVaultStats).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await vi.waitFor(() => expect(listVaultStats).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/fallback vault data/i)).toBeNull();
    expect(screen.queryByText("Total Value Locked")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Protocol Vaults" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "User Vaults" })).toBeNull();
  });
});
