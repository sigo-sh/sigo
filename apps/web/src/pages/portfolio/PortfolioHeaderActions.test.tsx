// @vitest-environment jsdom
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { AccountAbstractionMode } from "@sigla/account";
import type { CoreEvmTransferAsset } from "@sigla/funds";
import { safeBN, type Address } from "@sigla/shared-kernel";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import type { CoreEvmTransferAssetOption } from "@/account";

import type {
  PortfolioAccountActions,
  PortfolioEvmTransferDialogData,
} from "./header/portfolioAccountActions";
import { PortfolioPage } from "./PortfolioPage";
import { activatePortfolioTestI18n, installPortfolioDomMocks } from "./testing/portfolioTestSetup";
import type { PortfolioPageData } from "./types";

installPortfolioDomMocks();

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { readonly children: ReactNode }) => children,
}));

const accountType = vi.hoisted(() => ({ ready: true }));

// 三个弹窗各有自己的测试；这里只断言顶栏把谁、带什么初值打开。
vi.mock("@/account", async (importOriginal) => {
  const { useState } = await import("react");
  return {
    ...(await importOriginal<typeof import("@/account")>()),
    OwnAccountActivityView: () => null,
    AccountTypeDialog: ({
      renderTrigger,
    }: {
      readonly renderTrigger: (props: {
        readonly onOpen: () => void;
        readonly disabled: boolean;
      }) => ReactNode;
    }) => {
      const [open, setOpen] = useState(false);
      return (
        <>
          {renderTrigger({ onOpen: () => setOpen(true), disabled: !accountType.ready })}
          {open ? <div role="dialog" aria-label="Account Type" /> : null}
        </>
      );
    },
    CoreEvmTransferDialog: ({
      initialAsset,
      assetOptions,
    }: {
      readonly initialAsset: CoreEvmTransferAssetOption;
      readonly assetOptions: readonly CoreEvmTransferAssetOption[];
    }) => (
      <div role="dialog" aria-label="EVM Transfer" data-initial={initialAsset.coin}>
        {assetOptions.map((option) => option.coin).join(",")}
      </div>
    ),
  };
});

// FeeDialog 自带 staking 读源（useStakingSummary 需 StakingRuntime），本页测试不涉其内容。
vi.mock("./overview/FeeDialog", () => ({ FeeDialog: () => null }));

vi.mock("./header/PortfolioStakeDialog", () => ({
  PortfolioStakeDialog: () => <div role="dialog" aria-label="Stake HYPE" />,
}));

vi.mock("./header/LinkStakingDialog", () => ({
  LinkStakingDialog: () => (
    <div
      role="dialog"
      aria-label="Link Trading and Staking Accounts"
      data-testid="link-staking-dialog"
    />
  ),
}));

vi.mock("./header/StablecoinSwapDialog", () => ({
  StablecoinSwapDialog: () => <div role="dialog" aria-label="Swap Stablecoins" />,
}));

vi.mock("./overview/ReferralCard", () => ({ ReferralCard: () => null }));

beforeAll(() => activatePortfolioTestI18n(i18n));

afterEach(() => {
  accountType.ready = true;
  cleanup();
});

// 稿 web-portfolio 的顶栏顺序（Send 已收进余额行）。
const HEADER_ORDER = ["Stake", "Swap", "EVM · Core", "Account type", "Withdraw", "Deposit"];

function transferAsset(coin: string, tokenIndex: number): CoreEvmTransferAssetOption {
  return {
    asset: { name: coin, tokenIndex } as CoreEvmTransferAsset,
    coin,
    coreBalance: new BigNumber(1),
    spotUsdcValue: null,
    evmUsdcValue: null,
  };
}

const READY_ACTIONS: PortfolioAccountActions = {
  stake: { status: "ready" },
  linkStaking: { status: "ready" },
  evmTransfer: {
    status: "ready",
    dialogProps: (): PortfolioEvmTransferDialogData => ({
      initialAsset: transferAsset("USDC", 0),
      assetOptions: [transferAsset("USDC", 0), transferAsset("HYPE", 150)],
      coreHypeBalance: new BigNumber(1),
      refreshCoreBalances: () => Promise.resolve(),
    }),
  },
};

const ACCOUNT_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;

interface PortfolioAccountFixture {
  readonly accountAddress?: Address | undefined;
  /** 显式传 `undefined` = 账户模式还没读到（已连接、userAbstraction 首帧未到）。 */
  readonly accountMode?: AccountAbstractionMode | undefined;
}

function makePortfolioData(
  accountActions: PortfolioAccountActions,
  account: PortfolioAccountFixture = {},
): PortfolioPageData {
  const accountMode = "accountMode" in account ? account.accountMode : "unifiedAccount";
  return {
    accountAddress: "accountAddress" in account ? account.accountAddress : ACCOUNT_ADDRESS,
    ...(accountMode === undefined ? {} : { accountMode }),
    accountActions,
    overview: {
      totalEquityUsdc: "1000",
      tradingEquityUsdc: "1000",
      vaultEquityUsdc: "0",
      earnBalanceUsdc: "0",
      stakingEquityUsdc: "0",
      stakingAccountHype: "0",
      components: [{ component: "trading", equityUsdc: "1000" }],
    },
    history: [],
    volumeHistory: [],
    userFeeOverview: {
      rollingVolumeUsdc: safeBN("0"),
      perps: { takerRate: "0", makerRate: "0" },
      spot: { takerRate: "0", makerRate: "0" },
    },
    isVolumeHistoryLoading: false,
    isVolumeHistoryError: false,
    activity: {
      balances: [],
      positions: [],
      openOrders: [],
      twap: [],
      tradeHistory: [],
      fundingHistory: [],
      orderHistory: [],
      interest: [],
      transfers: [],
    },
    isOverviewLoading: false,
    isHistoryLoading: false,
    isLoading: false,
    isError: false,
    onRefresh: vi.fn(),
  };
}

function renderPortfolio(
  accountActions: PortfolioAccountActions = READY_ACTIONS,
  account: PortfolioAccountFixture = {},
) {
  const onDeposit = vi.fn();
  const onWithdraw = vi.fn();
  const onInternalTransfer = vi.fn();
  render(
    <I18nProvider i18n={i18n}>
      <TooltipProvider>
        <PortfolioPage
          portfolioData={makePortfolioData(accountActions, account)}
          onDeposit={onDeposit}
          onWithdraw={onWithdraw}
          onInternalTransfer={onInternalTransfer}
        />
      </TooltipProvider>
    </I18nProvider>,
  );
  return { onDeposit, onWithdraw, onInternalTransfer };
}

function headerButtons(): HTMLButtonElement[] {
  return within(screen.getByTestId("portfolio-header-actions")).getAllByRole("button");
}

function unavailableReason(name: string): string | null | undefined {
  const button = screen.getByRole("button", { name });
  expect(button).toHaveProperty("disabled", true);
  return document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent;
}

describe("Portfolio 顶栏动作簇", () => {
  it("顺序与文案照稿，每颗带图标，Deposit 是唯一 primary，顶栏没有 Send", () => {
    renderPortfolio();
    const buttons = headerButtons();
    // 夹具是 Unified 账户：Perps · Spot 不渲染。
    expect(buttons.map((button) => button.textContent)).toEqual(HEADER_ORDER);
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    expect(buttons.every((button) => button.querySelector("svg") !== null)).toBe(true);
    expect(buttons.filter((button) => button.dataset["variant"] === "primary")).toEqual([
      screen.getByRole("button", { name: "Deposit" }),
    ]);
    expect(
      buttons
        .filter((button) => button.textContent !== "Deposit")
        .every((button) => button.dataset["variant"] === "secondary"),
    ).toBe(true);
  });

  it("Stake 打开 Stake HYPE 弹窗", async () => {
    const user = userEvent.setup();
    renderPortfolio();
    const trigger = screen.getByRole("button", { name: "Stake" });
    expect(trigger).toHaveProperty("disabled", false);
    await user.click(trigger);
    expect(screen.getByRole("dialog", { name: "Stake HYPE" })).toBeTruthy();
  });

  it.each([
    ["connectRequired", "Connect a wallet to stake HYPE."],
    ["masterRequired", "Staking is only available from your master account."],
  ] as const)("Stake 闸 %s 时置灰，键盘可获知原因且点不开弹窗", async (reason, text) => {
    const user = userEvent.setup();
    renderPortfolio({ ...READY_ACTIONS, stake: { status: "unavailable", reason } });
    expect(unavailableReason("Stake")).toBe(text);
    const trigger = screen.getByRole("group", { description: text });
    act(() => trigger.focus());
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Stake" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Fees 卡的 Link staking 在门 ready 时打开 Link Staking 弹窗", async () => {
    const user = userEvent.setup();
    renderPortfolio();
    const trigger = screen.getByTestId("portfolio-link-staking");
    expect(trigger).toHaveProperty("disabled", false);
    await user.click(trigger);
    expect(screen.getByTestId("link-staking-dialog")).toBeTruthy();
  });

  it.each([
    ["connectRequired", "Connect a wallet to link staking accounts."],
    ["masterRequired", "Staking linking is only available from your master account."],
  ] as const)("Link staking 闸 %s 时置灰并给原因，点不开弹窗", async (reason, text) => {
    const user = userEvent.setup();
    renderPortfolio({ ...READY_ACTIONS, linkStaking: { status: "unavailable", reason } });
    expect(screen.getByTestId("portfolio-link-staking")).toHaveProperty("disabled", true);
    expect(screen.getByRole("group", { description: text })).toBeTruthy();
    await user.click(screen.getByTestId("portfolio-link-staking"));
    expect(screen.queryByTestId("link-staking-dialog")).toBeNull();
  });

  it.each([
    ["已连接", ACCOUNT_ADDRESS],
    ["未连接（签名门由弹窗内写动作处理）", undefined],
  ] as const)("Swap 恒可点并打开稳定币互换弹窗（%s）", async (_label, accountAddress) => {
    const user = userEvent.setup();
    renderPortfolio(READY_ACTIONS, { accountAddress });
    const trigger = screen.getByRole("button", { name: "Swap" });
    expect(trigger).toHaveProperty("disabled", false);
    await user.click(trigger);
    expect(screen.getByRole("dialog", { name: "Swap Stablecoins" })).toBeTruthy();
  });

  it("Account Type 打开账户类型弹窗；账户模式未就绪时置灰并说明原因", async () => {
    const user = userEvent.setup();
    renderPortfolio();
    await user.click(screen.getByRole("button", { name: "Account type" }));
    expect(screen.getByRole("dialog", { name: "Account Type" })).toBeTruthy();

    cleanup();
    accountType.ready = false;
    renderPortfolio();
    expect(unavailableReason("Account type")).toBe("Connect a wallet to manage your account type.");
  });

  it("EVM · Core 打开 EVM Transfer 弹窗：默认 USDC，候选含其他已链接持仓币", async () => {
    const user = userEvent.setup();
    renderPortfolio();
    await user.click(screen.getByRole("button", { name: "EVM · Core" }));
    const dialog = screen.getByRole("dialog", { name: "EVM Transfer" });
    expect(dialog.dataset["initial"]).toBe("USDC");
    expect(dialog.textContent).toBe("USDC,HYPE");
  });

  it.each([
    ["transfersDisabled", "HyperEVM transfers are currently unavailable."],
    ["gasBalanceUnavailable", "HyperEVM HYPE gas balance is unavailable"],
    ["connectRequired", "Connect a wallet to transfer between HyperEVM and Core."],
    ["masterRequired", "HyperEVM transfers are only available from your master account."],
    ["metadataUnavailable", "Transfer metadata is unavailable"],
  ] as const)("EVM · Core 闸 %s 时置灰并显示原因", (reason, text) => {
    renderPortfolio({ ...READY_ACTIONS, evmTransfer: { status: "unavailable", reason } });
    expect(unavailableReason("EVM · Core")).toBe(text);
  });

  it("EVM · Core 加载中只置灰、不给原因（同交易页 Transfer）", () => {
    renderPortfolio({ ...READY_ACTIONS, evmTransfer: { status: "loading" } });
    const button = screen.getByRole("button", { name: "EVM · Core" });
    expect(button).toHaveProperty("disabled", true);
    expect(button.getAttribute("aria-describedby")).toBeNull();
  });

  // HL 官方 Portfolio bundle：`!isUnified(abstraction) && <Perps · Spot>`，插在 Swap Stablecoins 与
  // EVM · Core 之间；isUnified 只认 unifiedAccount / portfolioMargin。
  it.each(["disabled", "default", "dexAbstraction"] as const)(
    "Manual 账户（%s）显示 Perps · Spot，位于 Swap Stablecoins 与 EVM · Core 之间，点击打开内部划转",
    async (accountMode) => {
      const user = userEvent.setup();
      const { onInternalTransfer } = renderPortfolio(READY_ACTIONS, { accountMode });
      expect(headerButtons().map((button) => button.textContent)).toEqual([
        ...HEADER_ORDER.slice(0, 2),
        "Perps · Spot",
        ...HEADER_ORDER.slice(2),
      ]);
      const transfer = screen.getByRole("button", { name: "Perps · Spot" });
      expect(transfer.dataset["variant"]).toBe("secondary");
      await user.click(transfer);
      expect(onInternalTransfer).toHaveBeenCalledOnce();
    },
  );

  it.each(["unifiedAccount", "portfolioMargin"] as const)(
    "Unified / Portfolio Margin 账户（%s）不渲染 Perps · Spot",
    (accountMode) => {
      renderPortfolio(READY_ACTIONS, { accountMode });
      expect(screen.queryByRole("button", { name: "Perps · Spot" })).toBeNull();
      expect(headerButtons().map((button) => button.textContent)).toEqual(HEADER_ORDER);
    },
  );

  it("已连接但账户模式未读到时不渲染 Perps · Spot（不让 Unified 账户闪一下）", () => {
    renderPortfolio(READY_ACTIONS, { accountMode: undefined });
    expect(screen.queryByRole("button", { name: "Perps · Spot" })).toBeNull();
  });

  it("未连接钱包时同 HL 显示 Perps · Spot，点击交给登录门", async () => {
    const user = userEvent.setup();
    const { onInternalTransfer } = renderPortfolio(READY_ACTIONS, {
      accountAddress: undefined,
      accountMode: undefined,
    });
    await user.click(screen.getByRole("button", { name: "Perps · Spot" }));
    expect(onInternalTransfer).toHaveBeenCalledOnce();
  });

  it("Withdraw / Deposit 行为不变", async () => {
    const user = userEvent.setup();
    const { onDeposit, onWithdraw } = renderPortfolio();
    await user.click(screen.getByRole("button", { name: "Withdraw" }));
    await user.click(screen.getByRole("button", { name: "Deposit" }));
    expect(onWithdraw).toHaveBeenCalledOnce();
    expect(onDeposit).toHaveBeenCalledOnce();
  });
});
