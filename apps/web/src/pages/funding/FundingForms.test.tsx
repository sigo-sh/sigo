// @vitest-environment jsdom
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { UserRejectedRequestError } from "viem";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ChainSwitchError } from "@sigla/account/testing";
import type { FundingRoute, FundingRouteId, FundingRouteNetworkConfig } from "@sigla/funds";
import {
  defaultUsdcRouting,
  fundingRouteQuote,
  getDefaultFundingRoute,
  getFundingRoutes,
  resolveUsdcRouting,
  TestFundsProvider,
} from "@sigla/funds/testing";
import { RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { setDisplayVerboseErrors } from "@sigla/trade-settings";

import { bindPlatformRuntime, platformRuntime } from "@/boot/platformRuntime";

import { DepositForm } from "./deposit/DepositForm";
import { WithdrawForm } from "./withdraw/WithdrawForm";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

const network = "mainnet" as const;
const LEGACY_BRIDGE_DEPOSIT_ROUTE = getDefaultFundingRoute(
  getFundingRoutes(platformRuntime.network, "deposit", defaultUsdcRouting(platformRuntime.network)),
);
const testnetRouteConfig: FundingRouteNetworkConfig = {
  getCurrentNetwork: () => "testnet",
  getChainId: () => 421_614,
  getRpcUrl: () => "https://rpc.example",
  getUsdcDecimals: () => 6,
  getMinDepositUsdc: () => "5",
  getCircleUsdcAddress: () => "0x1111111111111111111111111111111111111111",
  getCctpExtensionAddress: () => "0x2222222222222222222222222222222222222222",
  getCctpForwarderAddress: () => "0x3333333333333333333333333333333333333333",
  getCoreDepositWalletAddress: () => "0x4444444444444444444444444444444444444444",
  getHyperEvmRpcUrl: () => "https://hyperevm.example",
  getHyperEvmChainId: () => 998,
  getLegacyUsdcAddress: () => "0x5555555555555555555555555555555555555555",
  getLegacyBridgeAddress: () => "0x6666666666666666666666666666666666666666",
  isCctpFundingEnabled: () => true,
};
const TESTNET_ROUTES = getFundingRoutes(
  testnetRouteConfig,
  "deposit",
  resolveUsdcRouting({ depositRoute: "cctp", withdrawalRoute: "cctp" }, true),
);
function requireTestnetRoute(id: FundingRouteId): FundingRoute {
  const route = TESTNET_ROUTES.find((candidate) => candidate.id === id);
  if (!route) throw new Error(`Missing test route ${id}`);
  return route;
}
const CCTP_ROUTE = requireTestnetRoute("cctp");
const TESTNET_LEGACY_ROUTE = requireTestnetRoute("legacy-bridge");
// Asset / Chain 两个下拉现由宿主按 capability 投影传入（SIGLA-294）；表单测试固定喂 USDC 那一档。
const FUNDING_ASSET_PROPS = {
  asset: "USDC",
  assetOptions: [{ value: "USDC", label: "USDC" }] as const,
  onAssetChange: vi.fn(),
};
const WITHDRAW_ROUTE_PROPS = {
  masterAddress: "0x1111111111111111111111111111111111111111",
  route: LEGACY_BRIDGE_DEPOSIT_ROUTE,
  quote: fundingRouteQuote(LEGACY_BRIDGE_DEPOSIT_ROUTE, "withdraw", null),
  routes: getFundingRoutes(
    platformRuntime.network,
    "withdraw",
    defaultUsdcRouting(platformRuntime.network),
  ),
};
// 表单里的 funds hook 读平台 runtime（ADR-0323 §3）：绑壳的同一实例；走 `wrapper` 让 rerender 也带上。
// 提现目的地制裁闸是真 React Query 查询（ADR-0160），跑在测试 funds runtime 上；本文件只测外部钱包固定目的地，
// 不会发查询（info 未摆替身，真发了即拒）。
const PlatformRuntimeWrapper = ({ children }: { children: ReactNode }) => (
  <RuntimeRegistryProvider create={() => [bindPlatformRuntime()]}>
    <TestFundsProvider>{children}</TestFundsProvider>
  </RuntimeRegistryProvider>
);
const renderWithI18n = (node: ReactNode) =>
  render(<I18nProvider i18n={i18n}>{node}</I18nProvider>, { wrapper: PlatformRuntimeWrapper });

async function expectFundingAmountInputToRejectInvalidCandidates(node: ReactNode) {
  const user = userEvent.setup();
  renderWithI18n(node);

  const input = screen.getByRole("textbox") as HTMLInputElement;
  await user.click(input);
  for (const invalidValue of ["abc", "-5", "1e5", "1.2.3"]) {
    await user.paste(invalidValue);
    expect(input.value).toBe("");
  }

  await user.type(input, "0.01");
  expect(input.value).toBe("0.01");
  await user.type(input, "a");
  expect(input.value).toBe("0.01");
}

describe("funding 钱包错误映射", () => {
  beforeEach(() => {
    setDisplayVerboseErrors(false);
  });
  it("充值切链失败展示统一壳文案，不透出底层错误", () => {
    renderWithI18n(
      <DepositForm
        {...FUNDING_ASSET_PROPS}
        walletType="external"
        masterAddress="0x1111111111111111111111111111111111111111"
        quote={fundingRouteQuote(LEGACY_BRIDGE_DEPOSIT_ROUTE, "deposit", null)}
        walletBalance={new BigNumber(10)}
        network={network}
        route={LEGACY_BRIDGE_DEPOSIT_ROUTE}
        pending={false}
        error={new ChainSwitchError(42161, { cause: new Error("provider secret") })}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByText("Network switch failed")).toBeTruthy();
    expect(screen.queryByText(/provider secret/)).toBeNull();
  });

  it("external 充值 gas 报价落后时展示可重提的安全摘要", () => {
    renderWithI18n(
      <DepositForm
        {...FUNDING_ASSET_PROPS}
        walletType="external"
        masterAddress="0x1111111111111111111111111111111111111111"
        quote={fundingRouteQuote(LEGACY_BRIDGE_DEPOSIT_ROUTE, "deposit", null)}
        walletBalance={new BigNumber(10)}
        network={network}
        route={LEGACY_BRIDGE_DEPOSIT_ROUTE}
        pending={false}
        error={
          new Error(
            "max fee per gas less than block base fee: address 0x7FEA6971Eb1663623690Edbb779a05DD9440d824, maxFeePerGas: 20000000 baseFee: 20042000",
          )
        }
        onSubmit={vi.fn()}
      />,
    );

    expect(
      screen.getByText(
        "Network fees changed before submission. Submit the deposit again to refresh the gas estimate.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/0x7FEA|20000000|20042000/)).toBeNull();
    expect(screen.queryByText(/Something went wrong/)).toBeNull();
  });

  it("external 充值收到 raw EIP-1193 4001 时说明已取消且未提交交易", () => {
    const error = Object.assign(new Error("User rejected the request"), { code: 4001 });

    renderWithI18n(
      <DepositForm
        {...FUNDING_ASSET_PROPS}
        walletType="external"
        masterAddress="0x1111111111111111111111111111111111111111"
        quote={fundingRouteQuote(LEGACY_BRIDGE_DEPOSIT_ROUTE, "deposit", null)}
        walletBalance={new BigNumber(10)}
        network={network}
        route={LEGACY_BRIDGE_DEPOSIT_ROUTE}
        pending={false}
        error={error}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByText("Rejected in your wallet. Nothing was sent.")).toBeTruthy();
    expect(screen.queryByText(/Something went wrong/)).toBeNull();
  });

  it("external 充值 gas 资产不足时明确要求补充 ETH 而非 USDC", () => {
    renderWithI18n(
      <DepositForm
        {...FUNDING_ASSET_PROPS}
        walletType="external"
        masterAddress="0x1111111111111111111111111111111111111111"
        quote={fundingRouteQuote(LEGACY_BRIDGE_DEPOSIT_ROUTE, "deposit", null)}
        walletBalance={new BigNumber(10)}
        network={network}
        route={LEGACY_BRIDGE_DEPOSIT_ROUTE}
        pending={false}
        error={new Error("insufficient funds for gas * price + value")}
        onSubmit={vi.fn()}
      />,
    );

    expect(
      screen.getByText("Add a small amount of ETH to your wallet to pay the Arbitrum network fee."),
    ).toBeTruthy();
    expect(screen.queryByText(/USDC.*network fee/i)).toBeNull();
  });

  it("无法安全分类的充值异常展示中性兜底且不承诺重试", () => {
    renderWithI18n(
      <DepositForm
        {...FUNDING_ASSET_PROPS}
        walletType="external"
        masterAddress="0x1111111111111111111111111111111111111111"
        quote={fundingRouteQuote(LEGACY_BRIDGE_DEPOSIT_ROUTE, "deposit", null)}
        walletBalance={new BigNumber(10)}
        network={network}
        route={LEGACY_BRIDGE_DEPOSIT_ROUTE}
        pending={false}
        error={new Error("upstream secret payload")}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByText("The funding request could not be completed.")).toBeTruthy();
    expect(screen.queryByText(/Please try again|upstream secret payload/)).toBeNull();
  });

  it("提现切链失败展示统一壳文案，不透出底层错误", () => {
    renderWithI18n(
      <WithdrawForm
        destinationMode="connected-wallet"
        {...FUNDING_ASSET_PROPS}
        {...WITHDRAW_ROUTE_PROPS}
        maxUsdc={new BigNumber(10)}
        network={network}
        pending={false}
        error={new ChainSwitchError(42161, { cause: new Error("provider secret") })}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByText("Network switch failed")).toBeTruthy();
    expect(screen.queryByText(/provider secret/)).toBeNull();
  });

  it("shared withdraw 消费方保留既有拒签摘要", () => {
    renderWithI18n(
      <WithdrawForm
        destinationMode="connected-wallet"
        {...FUNDING_ASSET_PROPS}
        {...WITHDRAW_ROUTE_PROPS}
        maxUsdc={new BigNumber(10)}
        network={network}
        pending={false}
        error={new UserRejectedRequestError(new Error("User rejected the request."))}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByText("Request rejected in your wallet")).toBeTruthy();
  });

  it("embedded deposit 保留既有切链失败展示", () => {
    renderWithI18n(
      <DepositForm
        {...FUNDING_ASSET_PROPS}
        walletType="embedded"
        onDone={vi.fn()}
        masterAddress="0x1111111111111111111111111111111111111111"
        quote={fundingRouteQuote(LEGACY_BRIDGE_DEPOSIT_ROUTE, "deposit", null)}
        network={network}
        route={LEGACY_BRIDGE_DEPOSIT_ROUTE}
        autoPhase="error"
        error={new ChainSwitchError(42161, { cause: new Error("provider secret") })}
      />,
    );

    expect(screen.getByText("Network switch failed")).toBeTruthy();
    expect(screen.queryByText(/provider secret/)).toBeNull();
  });

  it("embedded deposit 不把自动桥拒绝描述成用户主动取消", () => {
    renderWithI18n(
      <DepositForm
        {...FUNDING_ASSET_PROPS}
        walletType="embedded"
        onDone={vi.fn()}
        masterAddress="0x1111111111111111111111111111111111111111"
        quote={fundingRouteQuote(LEGACY_BRIDGE_DEPOSIT_ROUTE, "deposit", null)}
        network={network}
        route={LEGACY_BRIDGE_DEPOSIT_ROUTE}
        autoPhase="error"
        error={new UserRejectedRequestError(new Error("User rejected the request."))}
      />,
    );

    expect(screen.getByText("Request rejected in your wallet")).toBeTruthy();
    expect(screen.queryByText(/You canceled|No transaction was submitted/)).toBeNull();
  });

  it("verbose 开启后资金写错误保留摘要，并展示净化后的次级原因", () => {
    setDisplayVerboseErrors(true);
    renderWithI18n(
      <WithdrawForm
        destinationMode="connected-wallet"
        {...FUNDING_ASSET_PROPS}
        {...WITHDRAW_ROUTE_PROPS}
        maxUsdc={new BigNumber(10)}
        network={network}
        pending={false}
        error={new ChainSwitchError(42161, { cause: new Error("RPC unavailable") })}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByText("Network switch failed")).toBeTruthy();
    expect(screen.getByText("RPC unavailable")).toBeTruthy();
  });

  it("verbose 开启也不展示未进入 allowlist 的 gas RPC 原句", () => {
    setDisplayVerboseErrors(true);
    renderWithI18n(
      <DepositForm
        {...FUNDING_ASSET_PROPS}
        walletType="external"
        masterAddress="0x1111111111111111111111111111111111111111"
        quote={fundingRouteQuote(LEGACY_BRIDGE_DEPOSIT_ROUTE, "deposit", null)}
        walletBalance={new BigNumber(10)}
        network={network}
        route={LEGACY_BRIDGE_DEPOSIT_ROUTE}
        pending={false}
        error={
          new Error(
            "max fee per gas less than block base fee: address 0x7FEA6971Eb1663623690Edbb779a05DD9440d824, maxFeePerGas: 20000000 baseFee: 20042000",
          )
        }
        onSubmit={vi.fn()}
      />,
    );

    expect(
      screen.getByText(
        "Network fees changed before submission. Submit the deposit again to refresh the gas estimate.",
      ),
    ).toBeTruthy();
    expect(screen.queryByTestId("technical-error-detail")).toBeNull();
  });
});

describe("external 充值提交反馈", () => {
  it("pending 时用明确进行中文案替代金额 CTA", () => {
    const view = renderWithI18n(
      <DepositForm
        {...FUNDING_ASSET_PROPS}
        walletType="external"
        masterAddress="0x1111111111111111111111111111111111111111"
        quote={fundingRouteQuote(LEGACY_BRIDGE_DEPOSIT_ROUTE, "deposit", null)}
        walletBalance={new BigNumber(10)}
        network={network}
        route={LEGACY_BRIDGE_DEPOSIT_ROUTE}
        pending={false}
        error={null}
        onSubmit={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText("0.00"), { target: { value: "5" } });
    expect(screen.getByRole("button", { name: "Deposit 5 USDC" })).toBeTruthy();

    view.rerender(
      <I18nProvider i18n={i18n}>
        <DepositForm
          {...FUNDING_ASSET_PROPS}
          walletType="external"
          masterAddress="0x1111111111111111111111111111111111111111"
          quote={fundingRouteQuote(LEGACY_BRIDGE_DEPOSIT_ROUTE, "deposit", null)}
          walletBalance={new BigNumber(10)}
          network={network}
          route={LEGACY_BRIDGE_DEPOSIT_ROUTE}
          pending
          error={null}
          onSubmit={vi.fn()}
        />
      </I18nProvider>,
    );

    const submitButton = screen.getByRole("button", { name: "Confirming deposit…" });
    expect(screen.queryByRole("button", { name: "Deposit 5 USDC" })).toBeNull();
    expect((submitButton as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("Deposit / Withdraw 金额输入", () => {
  it("充值拒绝非十进制字面量，并保留上一个合法值", async () => {
    await expectFundingAmountInputToRejectInvalidCandidates(
      <DepositForm
        {...FUNDING_ASSET_PROPS}
        walletType="external"
        masterAddress="0x1111111111111111111111111111111111111111"
        quote={fundingRouteQuote(LEGACY_BRIDGE_DEPOSIT_ROUTE, "deposit", null)}
        walletBalance={new BigNumber(10)}
        network={network}
        route={LEGACY_BRIDGE_DEPOSIT_ROUTE}
        pending={false}
        error={null}
        onSubmit={vi.fn()}
      />,
    );
  });

  it("提现拒绝非十进制字面量，并保留上一个合法值", async () => {
    await expectFundingAmountInputToRejectInvalidCandidates(
      <WithdrawForm
        destinationMode="connected-wallet"
        {...FUNDING_ASSET_PROPS}
        {...WITHDRAW_ROUTE_PROPS}
        maxUsdc={new BigNumber(10)}
        network={network}
        pending={false}
        error={null}
        onSubmit={vi.fn()}
      />,
    );
  });

  it("充值超过资产精度（USDC 6 位）的那一位打不进（SIGLA-1291 新增精度闸）", async () => {
    const user = userEvent.setup();
    renderWithI18n(
      <DepositForm
        {...FUNDING_ASSET_PROPS}
        walletType="external"
        masterAddress="0x1111111111111111111111111111111111111111"
        quote={fundingRouteQuote(LEGACY_BRIDGE_DEPOSIT_ROUTE, "deposit", null)}
        walletBalance={new BigNumber(10)}
        network={network}
        route={LEGACY_BRIDGE_DEPOSIT_ROUTE}
        pending={false}
        error={null}
        onSubmit={vi.fn()}
      />,
    );

    const input = screen.getByPlaceholderText("0.00") as HTMLInputElement;
    await user.click(input);
    await user.type(input, "1.1234567");
    expect(input.value).toBe("1.123456");
  });
});

describe("Deposit / Withdraw 首屏确认信息", () => {
  it("external legacy Deposit 只展示当前环境的单一 Chain 渠道", () => {
    renderWithI18n(
      <DepositForm
        {...FUNDING_ASSET_PROPS}
        walletType="external"
        masterAddress="0x1111111111111111111111111111111111111111"
        quote={fundingRouteQuote(LEGACY_BRIDGE_DEPOSIT_ROUTE, "deposit", null)}
        walletBalance={new BigNumber(10)}
        network={network}
        route={LEGACY_BRIDGE_DEPOSIT_ROUTE}
        pending={false}
        error={null}
        onSubmit={vi.fn()}
      />,
    );

    // 头像圆 2 字母 + 符号 + 副行（稿 fd.caption）。
    expect(screen.getByRole("combobox", { name: "Asset" }).textContent).toBe(
      "USUSDCArbitrum → Perp account",
    );
    // 单一 route ⇒ 网络行锁定（无下拉），标「Only network supported」
    const networkRow = screen.getByTestId("deposit-network");
    // Legacy 是默认 route（唯一 Arbitrum 项）时标签即链名，不带 (Legacy Bridge) 后缀。
    expect(networkRow.textContent).toContain("Arbitrum");
    expect(networkRow.textContent).not.toContain("Legacy");
    expect(networkRow.textContent).toContain("Only network supported");
    expect(screen.queryByRole("combobox", { name: "Deposit from network" })).toBeNull();
    expect(screen.queryByText(/Mainnet ·|Testnet ·/)).toBeNull();
    expect(screen.queryByText("Add funds to your trading account.")).toBeNull();
  });

  it("embedded Deposit 保留地址、安全警示、gas 与最低充值信息", () => {
    const masterAddress = "0x1111111111111111111111111111111111111111";
    renderWithI18n(
      <DepositForm
        {...FUNDING_ASSET_PROPS}
        walletType="embedded"
        onDone={vi.fn()}
        masterAddress={masterAddress}
        quote={fundingRouteQuote(LEGACY_BRIDGE_DEPOSIT_ROUTE, "deposit", null)}
        network={network}
        route={LEGACY_BRIDGE_DEPOSIT_ROUTE}
        autoPhase="need-funds"
        error={null}
      />,
    );

    expect(screen.getByText(masterAddress)).toBeTruthy();
    // Legacy 是默认 route（唯一 Arbitrum 项）时标签即链名，不带 (Legacy Bridge) 后缀。
    expect(screen.getByTestId("deposit-network").textContent).toContain("Arbitrum");
    expect(screen.getByTestId("deposit-network").textContent).not.toContain("Legacy");
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
    expect(
      screen.getByText(/only accepts native USDC on Arbitrum One.*small amount of ETH for gas/i),
    ).toBeTruthy();
    expect(screen.getByText(/Minimum deposit is 5 USDC/i)).toBeTruthy();
  });

  it("Withdraw 金额为空时已展示资产、目标链、固定费与最低额规则", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderWithI18n(
      <WithdrawForm
        destinationMode="connected-wallet"
        {...FUNDING_ASSET_PROPS}
        {...WITHDRAW_ROUTE_PROPS}
        maxUsdc={new BigNumber(10)}
        network={network}
        pending={false}
        error={null}
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByRole("combobox", { name: "Asset" }).textContent).toBe(
      "USUSDCUSDC · Perp account",
    );
    // 目的地固定已连钱包；summary 常驻费用 / 净额；单一 route ⇒ 网络行锁定
    const destination = screen.getByTestId("withdraw-destination");
    expect(destination.textContent).toContain("0x1111…1111");
    expect(destination.textContent).toContain("Connected wallet");
    expect(screen.getByText("1 USDC")).toBeTruthy();
    expect(screen.getByText("0 USDC")).toBeTruthy();
    const networkRow = screen.getByTestId("withdraw-network");
    // Legacy 是默认 route（唯一 Arbitrum 项）时标签即链名，不带 (Legacy Bridge) 后缀。
    expect(networkRow.textContent).toContain("Arbitrum");
    expect(networkRow.textContent).not.toContain("Legacy");
    expect(screen.queryByRole("combobox", { name: "Withdraw to network" })).toBeNull();
    expect(screen.queryByText(/Mainnet ·|Testnet ·/)).toBeNull();

    await user.type(screen.getByPlaceholderText("0.00"), "1.999999");
    expect(
      (
        screen.getByRole("button", {
          name: "Minimum withdrawal: 2 USDC",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    await user.clear(screen.getByPlaceholderText("0.00"));
    await user.type(screen.getByPlaceholderText("0.00"), "2");
    await user.click(screen.getByRole("button", { name: "Withdraw 1 USDC" }));
    expect(onSubmit).toHaveBeenCalledWith("2", "0x1111111111111111111111111111111111111111");
  });

  it("network selection 更新时 Withdraw 标题与事实描述同步更新", () => {
    const view = renderWithI18n(
      <WithdrawForm
        destinationMode="connected-wallet"
        {...FUNDING_ASSET_PROPS}
        {...WITHDRAW_ROUTE_PROPS}
        maxUsdc={new BigNumber(10)}
        network={network}
        pending={false}
        error={null}
        onSubmit={vi.fn()}
      />,
    );

    view.rerender(
      <I18nProvider i18n={i18n}>
        <WithdrawForm
          destinationMode="connected-wallet"
          {...FUNDING_ASSET_PROPS}
          {...WITHDRAW_ROUTE_PROPS}
          maxUsdc={new BigNumber(10)}
          network="testnet"
          pending={false}
          error={null}
          onSubmit={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(
      screen.getByText("Withdrawn from your account to Arbitrum Sepolia. Minimum 2 USDC."),
    ).toBeTruthy();
  });

  it("Deposit 以真实 route 原子切换标题、fee/net 与到账资产警示", async () => {
    const user = userEvent.setup();
    const view = renderWithI18n(
      <DepositForm
        {...FUNDING_ASSET_PROPS}
        walletType="external"
        masterAddress="0x1111111111111111111111111111111111111111"
        quote={fundingRouteQuote(CCTP_ROUTE, "deposit", "0.2")}
        walletBalance={new BigNumber(10)}
        network="testnet"
        route={CCTP_ROUTE}
        routes={TESTNET_ROUTES}
        onRouteChange={vi.fn()}
        pending={false}
        error={null}
        onSubmit={vi.fn()}
      />,
    );

    await user.type(screen.getByPlaceholderText("0.00"), "10");
    // 两条 route ⇒ 网络行是下拉（可切 CCTP / Legacy）
    const network = screen.getByRole("combobox", { name: "Deposit from network" });
    expect(network.textContent).toBe("Arbitrum Sepolia");
    expect(screen.getByText("0.2 USDC")).toBeTruthy();
    expect(screen.getByText("9.8 USDC")).toBeTruthy();

    view.rerender(
      <I18nProvider i18n={i18n}>
        <DepositForm
          {...FUNDING_ASSET_PROPS}
          walletType="external"
          masterAddress="0x1111111111111111111111111111111111111111"
          quote={fundingRouteQuote(TESTNET_LEGACY_ROUTE, "deposit", null)}
          walletBalance={new BigNumber(10)}
          network="testnet"
          route={TESTNET_LEGACY_ROUTE}
          routes={TESTNET_ROUTES}
          onRouteChange={vi.fn()}
          pending={false}
          error={null}
          onSubmit={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(
      (screen.getByRole("combobox", { name: "Deposit from network" }) as HTMLButtonElement)
        .textContent,
    ).toBe("Arbitrum Sepolia (Legacy Bridge)");
    expect(screen.getByText(/Legacy Bridge uses USDC2, not Circle-native USDC\./)).toBeTruthy();
    expect(screen.queryByText("0.2 USDC")).toBeNull();
    expect(screen.getByText("Free")).toBeTruthy();
  });
});

describe("deposit 收款二维码（ADR-0145 Addendum：展示收款地址即附 QR）", () => {
  const address = "0x1111111111111111111111111111111111111111";

  it.each([CCTP_ROUTE, TESTNET_LEGACY_ROUTE])("embedded 钱包 $id route ⇒ 地址附 QR", (route) => {
    renderWithI18n(
      <DepositForm
        {...FUNDING_ASSET_PROPS}
        walletType="embedded"
        onDone={vi.fn()}
        masterAddress={address}
        quote={fundingRouteQuote(route, "deposit", route.id === "cctp" ? "0.2" : null)}
        network="testnet"
        route={route}
        routes={[route]}
        autoPhase="need-funds"
        error={null}
      />,
    );

    expect(screen.getByTestId("deposit-address-qr")).toBeTruthy();
    expect(screen.getByText(address)).toBeTruthy();
  });

  it("external 钱包 USDC 走本页签名、无收款地址 ⇒ 不出 QR", () => {
    renderWithI18n(
      <DepositForm
        {...FUNDING_ASSET_PROPS}
        walletType="external"
        masterAddress={address}
        quote={fundingRouteQuote(LEGACY_BRIDGE_DEPOSIT_ROUTE, "deposit", null)}
        network={network}
        route={LEGACY_BRIDGE_DEPOSIT_ROUTE}
        walletBalance={new BigNumber(10)}
        pending={false}
        error={null}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("deposit-address-qr")).toBeNull();
  });
});
