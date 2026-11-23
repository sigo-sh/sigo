// @vitest-environment jsdom
import type { ReactElement } from "react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import type { CoreEvmTransferAsset, FundingRoute } from "@sigla/funds";
import {
  HyperEvmWithdrawalBlockedError,
  TestFundsProvider,
  WithdrawWriteError,
} from "@sigla/funds/testing";
import type { Address } from "@sigla/shared-kernel";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { HyperEvmWithdrawForm } from "./HyperEvmWithdrawForm";

const onSubmit = vi.fn();
const MASTER = "0x1111111111111111111111111111111111111111" as Address;

/**
 * 真 `useCoreEvmTransfer` 跑在测试 funds runtime 上：HyperEVM 只读 client 给 gas 价 1 gwei、gas 估 200k
 * （= 0.0002 HYPE），USDC 余额 10、HYPE 余额 1；exchange 写口只摆 `sendAsset` 探针——表单只把金额交给宿主，
 * 不该在表单里执行转账。
 */
const sendAsset = vi.fn();
const HYPER_EVM = {
  getGasPrice: () => Promise.resolve(1_000_000_000n),
  estimateGas: () => Promise.resolve(200_000n),
  getBalance: () => Promise.resolve(10n ** 18n),
  readContract: ({ functionName }: { functionName: string }) =>
    Promise.resolve(functionName === "balanceOf" ? 10_000_000n : 0n),
};

function withFunds(ui: ReactElement) {
  return (
    <TestAccountProvider account={MASTER}>
      <TestFundsProvider io={{ hyperEvm: HYPER_EVM as never, exchange: { sendAsset } }}>
        {ui}
      </TestFundsProvider>
    </TestAccountProvider>
  );
}

const asset: CoreEvmTransferAsset = {
  name: "USDC",
  displayName: "USDC",
  tokenIndex: 0,
  tokenId: "0xusdc",
  hyperliquidToken: "USDC:0xusdc",
  systemAddress: "0x2000000000000000000000000000000000000000",
  kind: "erc20",
  evmContractAddress: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  coreDepositWalletAddress: null,
  coreWeiDecimals: 8,
  evmWeiDecimals: 6,
  extraWeiDecimals: -2,
  transferableDecimals: 6,
};

const route = {
  id: "hyperevm",
  labelKey: "hyperevm",
  asset: "USDC",
  network: "testnet",
  chainId: 998,
  balance: {
    kind: "erc20",
    rpcUrl: "https://hyperevm.example",
    tokenAddress: asset.evmContractAddress,
    decimals: 6,
  },
  creditDetection: "hypercore-equity",
  warning: "hyperevm-same-address",
  deposit: { kind: "core-evm-transfer" },
  withdraw: { kind: "core-evm-transfer" },
  destinationAsset: "USDC",
  coreEvmAsset: asset,
} as unknown as FundingRoute;

function renderForm(
  overrides: Partial<{
    pending: boolean;
    error: Error | null;
    notSent: boolean;
    defaultAmount: string;
  }> = {},
) {
  return render(
    withFunds(
      <HyperEvmWithdrawForm
        asset={asset}
        coreBalance={new BigNumber("8")}
        coreHypeBalance={new BigNumber("1")}
        refreshCoreBalances={vi.fn().mockResolvedValue(undefined)}
        masterAddress={MASTER}
        fundingAsset="USDC"
        assetOptions={[{ value: "USDC", label: "USDC" } as never]}
        onAssetChange={vi.fn()}
        route={route}
        routes={[route]}
        onRouteChange={vi.fn()}
        pending={overrides.pending ?? false}
        defaultAmount={overrides.defaultAmount}
        error={overrides.error ?? null}
        notSent={overrides.notSent ?? false}
        onSubmit={onSubmit}
      />,
    ),
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("HyperEvmWithdrawForm", () => {
  it("展示 HyperEVM 网络行、账户自身 HyperEVM 地址目的地、HYPE gas 与秒级到账；提交交给宿主（不在表单里执行转账）", async () => {
    renderForm();

    expect(screen.getByTestId("withdraw-hyperevm")).toBeTruthy();
    // 协议只能到自身地址（ADR-0160）：不叫 Connected wallet（内嵌钱包用户没有「连接」的钱包），也没有输入框。
    const destination = screen.getByTestId("withdraw-hyperevm-destination");
    expect(destination.textContent).toContain("Your account address on HyperEVM");
    expect(destination.textContent).not.toContain("Connected wallet");
    expect(destination.querySelector("input")).toBeNull();
    expect(await screen.findByText("0.00020000 HYPE")).toBeTruthy();
    expect(screen.getByText("A few seconds")).toBeTruthy();

    const amount = screen.getByTestId("withdraw-hyperevm-amount-input");
    fireEvent.change(amount, { target: { value: "2" } });
    // 改金额会按新金额重报 gas：报价回来前 preflight 不放行。
    await waitFor(() =>
      expect(screen.getByTestId("withdraw-hyperevm-submit")).toHaveProperty("disabled", false),
    );
    fireEvent.click(screen.getByTestId("withdraw-hyperevm-submit"));

    expect(onSubmit).toHaveBeenCalledWith("2");
    expect(sendAsset).not.toHaveBeenCalled();
  });

  it("提交中：CTA loading 且不可再提交", () => {
    renderForm({ pending: true, defaultAmount: "2" });
    fireEvent.click(screen.getByTestId("withdraw-hyperevm-submit"));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("拒签回到表单：带回上次金额，说 Nothing was sent", () => {
    renderForm({
      defaultAmount: "2",
      error: new WithdrawWriteError("preDispatch", "User rejected", {
        cause: Object.assign(new Error("User rejected the request"), { code: 4001 }),
      }),
    });
    expect((screen.getByTestId("withdraw-hyperevm-amount-input") as HTMLInputElement).value).toBe(
      "2",
    );
    expect(screen.getByText("Rejected in your wallet. Nothing was sent.")).toBeTruthy();
  });

  it.each([
    [
      "coreDepositWalletPaused",
      "Circle has paused USDC withdrawals to HyperEVM. Nothing was sent.",
    ],
    ["usdcPaused", "Circle has paused USDC on HyperEVM. Nothing was sent."],
    ["recipientBlacklisted", "This address can't receive USDC on HyperEVM. Nothing was sent."],
    [
      "unreadable",
      "We couldn't check HyperEVM before sending. Nothing was sent — try again in a moment.",
    ],
  ] as const)("提交前闸挡下（%s）：表单说明原因", (reason, text) => {
    renderForm({ error: new HyperEvmWithdrawalBlockedError(reason) });
    expect(screen.getByTestId("withdraw-hyperevm-blocked").textContent).toBe(text);
  });

  it("结果未知后核实确认没发出：说明 Nothing was sent，可直接重试", () => {
    renderForm({ notSent: true });
    expect(screen.getByTestId("withdraw-not-sent")).toBeTruthy();
  });
});
