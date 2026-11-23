// @vitest-environment jsdom
import type { ReactElement } from "react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import type { CoreEvmTransferAsset, FundingRoute } from "@sigla/funds";
import { TestFundsProvider } from "@sigla/funds/testing";
import type { Address } from "@sigla/shared-kernel";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { HyperEvmDepositForm } from "./HyperEvmDepositForm";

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

function renderForm({
  formAsset = asset,
  pending = false,
  signingStep = null,
  error = null,
}: {
  formAsset?: CoreEvmTransferAsset;
  pending?: boolean;
  signingStep?: "approve" | "deposit" | null;
  error?: Error | null;
} = {}) {
  return render(
    withFunds(
      <HyperEvmDepositForm
        asset={formAsset}
        coreBalance={new BigNumber("5")}
        coreHypeBalance={new BigNumber("1")}
        refreshCoreBalances={vi.fn().mockResolvedValue(undefined)}
        fundingAsset="USDC"
        assetOptions={[{ value: "USDC", label: "USDC" } as never]}
        onAssetChange={vi.fn()}
        route={route}
        routes={[route]}
        onRouteChange={vi.fn()}
        pending={pending}
        signingStep={signingStep}
        error={error}
        onSubmit={onSubmit}
      />,
    ),
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("HyperEvmDepositForm", () => {
  it("展示 HyperEVM 网络行、金额井与 HYPE gas 摘要，提交把金额交给宿主（进 Deposit Flow）", async () => {
    renderForm();

    expect(screen.getByTestId("deposit-hyperevm")).toBeTruthy();
    expect(await screen.findByText("0.00020000 HYPE")).toBeTruthy();

    const amount = screen.getByTestId("deposit-hyperevm-amount-input");
    fireEvent.change(amount, { target: { value: "1.5" } });
    // 改金额会按新金额重报 gas：报价回来前 preflight 不放行。
    await waitFor(() =>
      expect(screen.getByTestId("deposit-hyperevm-submit")).toHaveProperty("disabled", false),
    );
    fireEvent.click(screen.getByTestId("deposit-hyperevm-submit"));

    expect(onSubmit).toHaveBeenCalledWith("1.5");
    // 提交不再走 Core↔EVM transfer 自己的 runner（余额轮询判到账，ADR-0158）。
    expect(sendAsset).not.toHaveBeenCalled();
  });

  it("金额非法时禁用提交", () => {
    renderForm();
    const cta = screen.getByTestId("deposit-hyperevm-submit");
    expect(cta).toHaveProperty("disabled", true);
  });

  it("进行中禁用提交", () => {
    renderForm({ pending: true });
    fireEvent.change(screen.getByTestId("deposit-hyperevm-amount-input"), {
      target: { value: "1.5" },
    });
    expect(screen.getByTestId("deposit-hyperevm-submit")).toHaveProperty("disabled", true);
  });

  it.each([
    ["approve", "Step 1 of 2", "Approve USDC in your wallet"],
    ["deposit", "Step 2 of 2", "Confirm in your wallet"],
  ] as const)("两签签名中（%s）：CTA 写这一签在签什么，上方标「%s」", (signingStep, step, cta) => {
    renderForm({ pending: true, signingStep });

    expect(screen.getByTestId("deposit-hyperevm-signing-step").textContent).toBe(step);
    expect(screen.getByTestId("deposit-hyperevm-submit").textContent).toContain(cta);
  });

  it("单签签名中不显示步骤标签", () => {
    renderForm({ pending: true });

    expect(screen.queryByTestId("deposit-hyperevm-signing-step")).toBeNull();
    expect(screen.getByTestId("deposit-hyperevm-submit").textContent).toContain(
      "Confirming deposit…",
    );
  });

  it("CoreDepositWallet USDC 提前告知两次钱包确认；普通 ERC-20 不提示", () => {
    renderForm();
    expect(screen.queryByTestId("deposit-hyperevm-two-confirmations")).toBeNull();
    cleanup();
    renderForm({ formAsset: { ...asset, kind: "coreDepositWallet" } });
    expect(screen.getByTestId("deposit-hyperevm-two-confirmations")).toBeTruthy();
  });

  it("钱包拒签 ⇒ 显示「Nothing was sent」", () => {
    renderForm({ error: Object.assign(new Error("User rejected"), { code: 4001 }) });
    expect(screen.getByText(/Nothing was sent/)).toBeTruthy();
  });
});
