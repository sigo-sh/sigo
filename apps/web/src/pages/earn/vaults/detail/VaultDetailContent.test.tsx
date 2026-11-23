// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";
import { BALANCE_MASK, setHideBalances } from "@sigla/trade-settings";
import { bindVaultsPreferenceStorage, type VaultDetail } from "@sigla/vaults";
import { VAULT_RANGE_STORAGE_KEY } from "@sigla/vaults/testing";

import { useLocaleStore } from "@/platform/i18n/localeStore";
import { cleanup, fireEvent, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";
import { webVaultsPreferenceStorage } from "@/platform/vaults/webVaultsPreferenceStorage";

import { VaultDetailContent } from "./VaultDetailContent";

vi.mock("./VaultDetailTables", () => ({
  VaultDetailTables: () => <div data-testid="vault-detail-tables" />,
}));

const detail: VaultDetail = {
  id: "0x0000000000000000000000000000000000000001",
  name: "HLP",
  symbol: "HLP",
  kind: "protocol",
  status: "open",
  leader: "0x0000000000000000000000000000000000000002",
  description: "",
  aprPct: "0.68",
  tvlUsd: "1000",
  yourDepositUsd: "0",
  ageDays: 30,
  snapshot: {},
  portfolio: [
    {
      range: "day",
      accountValueHistory: [{ timestamp: 1, value: "1000" }],
      pnlHistory: [{ timestamp: 1, value: "4842.14" }],
      volumeUsd: "0",
    },
    {
      range: "week",
      accountValueHistory: [{ timestamp: 1, value: "1000" }],
      pnlHistory: [{ timestamp: 1, value: "20465.02" }],
      volumeUsd: "0",
    },
    {
      range: "month",
      accountValueHistory: [{ timestamp: 1, value: "1000" }],
      pnlHistory: [{ timestamp: 1, value: "67056.95" }],
      volumeUsd: "0",
    },
    {
      range: "allTime",
      accountValueHistory: [{ timestamp: 1, value: "1000" }],
      pnlHistory: [{ timestamp: 1, value: "-362523277.87" }],
      volumeUsd: "0",
    },
  ],
  followerState: null,
  followers: [],
  leaderFractionPct: "0",
  leaderCommissionPct: "0",
  maxDistributableUsd: "0",
  maxWithdrawableUsd: "0",
  allowDeposits: true,
  alwaysCloseOnWithdraw: false,
  relationship: "parent",
  parentVaultAddress: null,
  componentVaultAddresses: [],
};

const COMPONENTS = [
  "0x0000000000000000000000000000000000000011",
  "0x0000000000000000000000000000000000000012",
  "0x0000000000000000000000000000000000000013",
  "0x0000000000000000000000000000000000000014",
  "0x0000000000000000000000000000000000000015",
  "0x0000000000000000000000000000000000000016",
  "0x0000000000000000000000000000000000000017",
] as const satisfies VaultDetail["componentVaultAddresses"];

describe("VaultDetailContent", () => {
  beforeEach(() => {
    localStorage.clear();
    setHideBalances(false);
    bindVaultsPreferenceStorage(webVaultsPreferenceStorage);
    useLocaleStore.getState().setLang("en-US");
  });

  afterEach(() => {
    cleanup();
    setHideBalances(false);
    localStorage.clear();
    useLocaleStore.getState().setLang("en-US");
  });

  it.each(["en-US", "zh-CN"])(
    "parent 显示七个完整 component 地址，%s 链接进入子 vault",
    async (locale) => {
      useLocaleStore.getState().setLang(locale);
      const rootRoute = createRootRoute({ component: Outlet });
      const vaultRoute = createRoute({
        getParentRoute: () => rootRoute,
        path: "/$locale/vaults/$vaultAddress",
        component: () => {
          const { vaultAddress } = vaultRoute.useParams();
          const parent = vaultAddress === detail.id;
          return (
            <VaultDetailContent
              detail={{
                ...detail,
                id: vaultAddress,
                name: parent ? "HLP" : "Component Vault",
                kind: parent ? "protocol" : "user",
                relationship: parent ? "parent" : "child",
                parentVaultAddress: parent ? null : asAddress(detail.id),
                componentVaultAddresses: parent ? COMPONENTS : [],
              }}
              onBack={() => undefined}
              availableDepositUsdc={null}
              isTransferPending={false}
              isTransferUnconfirmed={false}
              onTransferClose={() => undefined}
              onTransfer={() => undefined}
            />
          );
        },
      });
      const router = createRouter({
        routeTree: rootRoute.addChildren([vaultRoute]),
        history: createMemoryHistory({ initialEntries: [`/${locale}/vaults/${detail.id}`] }),
      });
      await router.load();
      render(<RouterProvider router={router} />);

      const panel = await screen.findByRole("tabpanel", { name: "About" });
      expect(
        within(panel).getByText("This vault uses the following vaults as component strategies:"),
      ).toBeTruthy();
      const links = within(panel).getAllByRole("link");
      expect(links).toHaveLength(7);
      for (const address of COMPONENTS)
        expect(within(panel).getByRole("link", { name: address }).getAttribute("href")).toBe(
          `/${locale}/vaults/${address}`,
        );

      await userEvent.click(within(panel).getByRole("link", { name: COMPONENTS[0] }));
      expect(await screen.findByRole("heading", { name: "Component Vault" })).toBeTruthy();
      expect(router.state.location.pathname).toBe(`/${locale}/vaults/${COMPONENTS[0]}`);
      expect(
        screen.queryByText("This vault uses the following vaults as component strategies:"),
      ).toBeNull();
      expect(screen.queryByText("User Vault")).toBeNull();
      const monthReturn = screen.getByTestId("vault-detail-month-return");
      expect(within(monthReturn).getByText("-")).toBeTruthy();
      expect(within(monthReturn).queryByText("APR")).toBeNull();
      const breadcrumb = screen.getByRole("navigation", { name: "Vaults" });
      const parentLink = within(breadcrumb).getByRole("link", { name: "0x0000…0001" });
      expect(parentLink.getAttribute("href")).toBe(`/${locale}/vaults/${detail.id}`);
      await userEvent.click(parentLink);
      expect(await screen.findByRole("heading", { name: "HLP" })).toBeTruthy();
      expect(
        within(screen.getByRole("tabpanel", { name: "About" })).getAllByRole("link"),
      ).toHaveLength(7);
    },
  );

  it("normal 空数组不显示 components，description 地址保留纯文本", () => {
    render(
      <VaultDetailContent
        detail={{ ...detail, description: `Strategy at ${COMPONENTS[0]}` }}
        onBack={() => undefined}
        availableDepositUsdc={null}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransferClose={() => undefined}
        onTransfer={() => undefined}
      />,
    );
    const panel = screen.getByRole("tabpanel", { name: "About" });
    expect(within(panel).getByText(`Strategy at ${COMPONENTS[0]}`)).toBeTruthy();
    expect(within(panel).queryByRole("link")).toBeNull();
    expect(
      screen.queryByText("This vault uses the following vaults as component strategies:"),
    ).toBeNull();
  });

  it("页头 Deposit 打开金额弹窗，取消后回到无常驻表单的全宽详情", async () => {
    const user = userEvent.setup();
    const onTransfer = vi.fn();
    const { container } = render(
      <VaultDetailContent
        detail={detail}
        onBack={() => undefined}
        availableDepositUsdc={null}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransferClose={() => undefined}
        onTransfer={onTransfer}
      />,
    );
    expect(screen.queryByTestId("vault-transfer-amount")).toBeNull();
    expect(container.querySelector("aside")).toBeNull();
    expect(screen.getByRole("button", { name: "Withdraw" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Deposit" }));
    const dialog = screen.getByRole("dialog", { name: "Deposit" });
    expect(within(dialog).getByRole("textbox", { name: "Amount" })).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByTestId("vault-transfer-amount")).toBeNull();
    expect(onTransfer).not.toHaveBeenCalled();
  });

  it("有dust权益也能打开Withdraw；Escape关闭并返回触发器，再开Deposit清空金额", async () => {
    const user = userEvent.setup();
    render(
      <VaultDetailContent
        detail={{ ...detail, yourDepositUsd: "0.000333" }}
        onBack={() => undefined}
        availableDepositUsdc={null}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransferClose={() => undefined}
        onTransfer={() => undefined}
      />,
    );
    const withdraw = screen.getByRole("button", { name: "Withdraw" });
    expect(withdraw).toHaveProperty("disabled", false);
    await user.click(withdraw);
    await user.type(screen.getByLabelText("Amount"), "1");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(withdraw);
    await user.click(screen.getByRole("button", { name: "Deposit" }));
    expect(screen.getByLabelText("Amount")).toHaveProperty("value", "");
  });

  it.each([{ allowDeposits: false }, { status: "closed" as const }])(
    "禁存Vault页头Deposit disabled，已有权益仍允许打开Withdraw：%j",
    (closed) => {
      render(
        <VaultDetailContent
          detail={{ ...detail, ...closed, yourDepositUsd: "5" }}
          onBack={() => undefined}
          availableDepositUsdc={null}
          isTransferPending={false}
          isTransferUnconfirmed={false}
          onTransferClose={() => undefined}
          onTransfer={() => undefined}
        />,
      );
      expect(screen.getByRole("button", { name: "Deposit" })).toHaveProperty("disabled", true);
      expect(screen.getByRole("button", { name: "Withdraw" })).toHaveProperty("disabled", false);
    },
  );

  it("stats-data 无数据（tvl / age 为 null）→ TVL 印 --、leader 行不带 age，不伪装成零（SIGLA-991）", () => {
    render(
      <VaultDetailContent
        detail={{ ...detail, tvlUsd: null, ageDays: null }}
        onBack={() => undefined}
        availableDepositUsdc={null}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransferClose={() => undefined}
        onTransfer={() => undefined}
      />,
    );

    const tvlCard = screen.getByText("TVL").parentElement;
    if (!tvlCard) throw new Error("expected TVL card");
    expect(within(tvlCard).getByText("--")).toBeTruthy();
    expect(screen.queryByText(/d old/)).toBeNull();
  });

  it("PnL 图头切换窗口时只展示对应窗口金额，不把 APR 当作窗口收益率", () => {
    render(
      <VaultDetailContent
        detail={detail}
        onBack={() => undefined}
        availableDepositUsdc={null}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransferClose={() => undefined}
        onTransfer={() => undefined}
      />,
    );

    const ranges = [
      ["All-time", "$-362,523,277.87"],
      ["30D", "+$67,056.95"],
      ["7D", "+$20,465.02"],
      ["24h", "+$4,842.14"],
    ] as const;

    for (const [range, expectedPnl] of ranges) {
      fireEvent.click(screen.getByRole("button", { name: range }));
      const chartRegion = screen.getByRole("region", {
        name: new RegExp(`PnL\\s*·\\s*${range}`, "i"),
      });
      expect(within(chartRegion).getByText(expectedPnl)).toBeTruthy();
      expect(within(chartRegion).queryByText("+0.68%")).toBeNull();
    }
  });

  it("图表默认PNL，Account Value切换后仍以同vault显示且保留All-time窗口", async () => {
    render(
      <VaultDetailContent
        detail={detail}
        onBack={() => undefined}
        availableDepositUsdc={null}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransferClose={() => undefined}
        onTransfer={() => undefined}
      />,
    );
    expect(screen.getByRole("button", { name: "PNL" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Account Value" }));
    expect(screen.getByRole("region", { name: /Account Value\s*·\s*30D/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: "All-time" })).toBeTruthy();
    expect(await screen.findByRole("group", { name: "Vault chart" })).toBeTruthy();
  });

  it("档位缺快照时按钮禁用，且选中档落到唯一可用档（不静默画别的 range，SIGLA-568）", () => {
    // 静态兜底 detail 的形状：portfolio 只有硬标成 month 的一档。
    const monthOnly: VaultDetail = {
      ...detail,
      portfolio: detail.portfolio.filter((item) => item.range === "month"),
    };
    localStorage.setItem(VAULT_RANGE_STORAGE_KEY, "day");
    render(
      <VaultDetailContent
        detail={monthOnly}
        onBack={() => undefined}
        availableDepositUsdc={null}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransferClose={() => undefined}
        onTransfer={() => undefined}
      />,
    );

    for (const label of ["24h", "7D", "All-time"]) {
      expect(screen.getByRole("button", { name: label })).toHaveProperty("disabled", true);
    }
    expect(screen.getByRole("button", { name: "30D" })).toHaveProperty("disabled", false);
    // 偏好指向 day（无快照）→ 落到 month，headline 是 month 自己的数而非「标 24h 画 30D」。
    const chartRegion = screen.getByRole("region", { name: /PnL\s*·\s*30D/i });
    expect(within(chartRegion).getByText("+$67,056.95")).toBeTruthy();
    expect(screen.queryByRole("region", { name: /PnL\s*·\s*24h/i })).toBeNull();
  });

  it("整份 portfolio 缺失时 Performance 信息印 --，不伪造零", async () => {
    render(
      <VaultDetailContent
        detail={{ ...detail, portfolio: [] }}
        onBack={() => undefined}
        availableDepositUsdc={null}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransferClose={() => undefined}
        onTransfer={() => undefined}
      />,
    );

    await userEvent.click(screen.getByRole("tab", { name: "Vault Performance" }));
    const panel = screen.getByRole("tabpanel", { name: "Vault Performance" });
    expect(within(panel).getAllByText("--")).toHaveLength(3);
    expect(within(panel).queryByText("$0.00")).toBeNull();
  });

  it("restores the range selected on the vault list and persists detail changes", () => {
    localStorage.setItem(VAULT_RANGE_STORAGE_KEY, "week");
    render(
      <VaultDetailContent
        detail={detail}
        onBack={() => undefined}
        availableDepositUsdc={null}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransferClose={() => undefined}
        onTransfer={() => undefined}
      />,
    );

    expect(screen.getByRole("region", { name: /PnL\s*·\s*7D/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "24h" }));
    expect(localStorage.getItem(VAULT_RANGE_STORAGE_KEY)).toBe("day");
  });

  it("四头卡、默认About和独有项清理；切信息tab不替换vault图", async () => {
    render(
      <VaultDetailContent
        detail={{ ...detail, tvlUsd: "116470923.4", aprPct: "2.71" }}
        onBack={() => undefined}
        availableDepositUsdc={null}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransferClose={() => undefined}
        onTransfer={() => undefined}
      />,
    );
    expect(screen.getByText("$116,470,923")).toBeTruthy();
    expect(screen.getByText("Past Month Return")).toBeTruthy();
    expect(screen.getByText("3%")).toBeTruthy();
    expect(screen.getAllByText("APR")).toHaveLength(1);
    expect(screen.getByText("Your Deposits")).toBeTruthy();
    expect(screen.getByText("All-time Earned")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "About" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel", { name: "About" }).textContent).toContain(detail.leader);
    for (const name of ["Capacity", "Your Position", "Vault Details", "Max distributable"])
      expect(screen.queryByText(name)).toBeNull();
    expect(screen.queryByText(/Vaults can lose value/)).toBeNull();
    const chart = screen.getByRole("region", { name: /PnL\s*·\s*30D/i });
    const before = chart.textContent;
    await userEvent.click(screen.getByRole("tab", { name: "Vault Performance" }));
    expect(chart.textContent).toBe(before);
    expect(within(screen.getByRole("tabpanel")).getByText("Max Drawdown")).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: "Your Performance" }));
    expect(chart.textContent).toBe(before);
    expect(within(screen.getByRole("tabpanel")).getAllByText("N/A")).toHaveLength(3);
  });

  it("个人值取follower，隐私模式遮金额/回撤且中性色；真实零有值而未存款N/A保留", async () => {
    setHideBalances(true);
    const follower = {
      user: detail.leader,
      vaultEquityUsd: "12",
      pnlUsd: "-0.1",
      allTimePnlUsd: "0.3",
      daysFollowing: 1,
      vaultEntryTime: 0,
      lockupUntil: 0,
    };
    render(
      <VaultDetailContent
        detail={{ ...detail, followerState: follower }}
        onBack={() => undefined}
        availableDepositUsdc={null}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransferClose={() => undefined}
        onTransfer={() => undefined}
      />,
    );
    expect(screen.getAllByText(BALANCE_MASK)).toHaveLength(2);
    for (const value of screen.getAllByText(BALANCE_MASK))
      expect(value.className).not.toMatch(/text-long|text-short/);
    await userEvent.click(screen.getByRole("tab", { name: "Your Performance" }));
    expect(within(screen.getByRole("tabpanel")).getAllByText(BALANCE_MASK)).toHaveLength(3);
    expect(screen.queryByText("+$0.30")).toBeNull();
  });
  it("Vault回撤随图表窗口；个人零值不伪装N/A", async () => {
    const follower = {
      user: detail.leader,
      vaultEquityUsd: "0",
      pnlUsd: "0",
      allTimePnlUsd: "0",
      daysFollowing: 1,
      vaultEntryTime: 0,
      lockupUntil: 0,
    };
    const portfolio = [
      {
        range: "day" as const,
        accountValueHistory: [
          { timestamp: 1, value: "100" },
          { timestamp: 2, value: "90" },
        ],
        pnlHistory: [
          { timestamp: 1, value: "10" },
          { timestamp: 2, value: "0" },
        ],
        volumeUsd: "1000",
      },
      {
        range: "month" as const,
        accountValueHistory: [
          { timestamp: 1, value: "100" },
          { timestamp: 2, value: "80" },
        ],
        pnlHistory: [
          { timestamp: 1, value: "20" },
          { timestamp: 2, value: "0" },
        ],
        volumeUsd: "2000",
      },
    ];
    render(
      <VaultDetailContent
        detail={{ ...detail, portfolio, followerState: follower }}
        onBack={() => undefined}
        availableDepositUsdc={null}
        isTransferPending={false}
        isTransferUnconfirmed={false}
        onTransferClose={() => undefined}
        onTransfer={() => undefined}
      />,
    );
    await userEvent.click(screen.getByRole("tab", { name: "Vault Performance" }));
    expect(within(screen.getByRole("tabpanel")).getByText("20.00%")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "24h" }));
    expect(within(screen.getByRole("tabpanel")).getByText("10.00%")).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: "Your Performance" }));
    expect(within(screen.getByRole("tabpanel")).getAllByText("$0.00")).toHaveLength(2);
    expect(within(screen.getByRole("tabpanel")).queryByText("N/A")).toBeNull();
  });
});
