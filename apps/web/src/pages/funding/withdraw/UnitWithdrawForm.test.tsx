// @vitest-environment jsdom
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FundingCapability } from "@sigla/funds";
import {
  createCoreTokenSendAsset,
  TestFundsProvider,
  type TestFundsIoOptions,
} from "@sigla/funds/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime, type TestSpotRuntime } from "@sigla/spot/testing";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { UnitWithdrawForm } from "./UnitWithdrawForm";

const mocks = vi.hoisted(() => ({
  // Unit `/gen/...` 读口（funds io `readUnitGeneratedAddress` 替身，真 `useUnitWithdrawAddress` 经它反查）。
  unitGen:
    vi.fn<
      (apiUrl: string, request: UnitAddressRequest) => Promise<{ address: string; status: string }>
    >(),
  // HL exchange 写口 `spotSend`（测试 funds runtime 的 exchange 替身）：真 `useUnitWithdraw` 经它提交。
  spotSend: vi.fn<(params: unknown) => Promise<unknown>>(),
  spotAsset: null as ReturnType<typeof createCoreTokenSendAsset>,
  unsupported: false,
  // spot 余额快照（SIGLA-891）：total 与就绪态分开给，才能区分「未就绪」与「真 0」。
  spotTotal: "0.05",
  balanceStatus: "ready" as "loading" | "unavailable" | "ready",
  // spot 余额 HTTP 读口（`spotClearinghouseState`）：Retry 的写后回读落在这里。
  spotClearinghouseState: vi.fn(() => ({ balances: [] })),
}));

vi.mock("./useUnitWithdrawSpotAsset", () => ({
  useUnitWithdrawSpotAsset: () => ({
    asset: mocks.spotAsset,
    unsupported: mocks.unsupported,
    total: new BigNumber(mocks.spotTotal),
    hold: new BigNumber("0"),
    balanceStatus: mocks.balanceStatus,
  }),
}));

const CAPABILITY: FundingCapability = {
  id: "unit-withdraw:BTC:bitcoin",
  kind: "unit-withdraw",
  direction: "withdraw",
  asset: "BTC",
  chain: { id: "bitcoin", label: "Bitcoin" },
  form: "amount",
  minimum: "0.0003",
  fee: { amount: "0.00001", asset: "BTC" },
  eta: "14m",
  route: null,
  vendorAssetSymbol: "btc",
  coreToken: { name: "UBTC", tokenId: "0x8f254b963e8468305d409b33aa137c67" },
};

const VALID_BTC_DESTINATION = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";

const MASTER = asAddress("0x1111111111111111111111111111111111111111");

type UnitAddressRequest = Parameters<
  NonNullable<TestFundsIoOptions["readUnitGeneratedAddress"]>
>[1];

const PROTOCOL_ADDRESS = "0x1c498a93b145e7a73d69691e9023f6f308e1cc3f";
/** 真 `useUnitWithdrawAddress` 对着已格式校验的目的地址反查的 Unit `/gen` 参数（提现方向：源链恒 hyperliquid）。 */
const UNIT_GEN_REQUEST: UnitAddressRequest = {
  sourceChain: "hyperliquid",
  destinationChain: "bitcoin",
  asset: "btc",
  destinationAddress: VALID_BTC_DESTINATION as never,
};

function unitGenResponse(body: { address: string; status: string }) {
  return Promise.resolve(body);
}

let spotRuntime: TestSpotRuntime;

function renderForm(onDone = vi.fn(), capability: FundingCapability = CAPABILITY) {
  render(
    <RuntimeRegistryProvider
      create={() => [
        bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
        bindRuntime(spotRuntimeSlot, spotRuntime),
        // 写后回读（portfolio `useRefreshAccountBalances` → `useRefreshPerpsAccounts`）要 perps runtime 在场。
        bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime()),
      ]}
    >
      <TestFundsProvider
        io={{
          readUnitGeneratedAddress: (apiUrl, request) => mocks.unitGen(apiUrl, request),
          exchange: { spotSend: mocks.spotSend },
        }}
      >
        <UnitWithdrawForm
          capability={capability}
          wallet={
            {
              address: "0x1111111111111111111111111111111111111111",
            } as never
          }
          masterAddress="0x1111111111111111111111111111111111111111"
          network="mainnet"
          asset="BTC"
          assetOptions={[{ value: "BTC", label: "BTC" } as never]}
          onAssetChange={vi.fn()}
          onDone={onDone}
        />
      </TestFundsProvider>
    </RuntimeRegistryProvider>,
  );
  return { onDone };
}

beforeEach(() => {
  // 缺省：Unit 一直不回（解析中）。
  mocks.unitGen = vi.fn(() => new Promise<never>(() => undefined));
  mocks.spotSend = vi.fn(() => Promise.resolve({ status: "ok" }));
  mocks.spotTotal = "0.05";
  mocks.balanceStatus = "ready";
  mocks.unsupported = false;
  mocks.spotClearinghouseState = vi.fn(() => ({ balances: [] }));
  spotRuntime = createTestSpotRuntime({
    info: { spotClearinghouseState: () => mocks.spotClearinghouseState() },
  });
  mocks.spotAsset = createCoreTokenSendAsset({
    name: "UBTC",
    tokenIndex: 5,
    tokenId: "0x8f254b963e8468305d409b33aa137c67",
    weiDecimals: 8,
    isHyperEvmNative: false,
  });
});

afterEach(() => {
  cleanup();
});

function isDisabled(testId: string): boolean {
  return (screen.getByTestId(testId) as HTMLButtonElement).disabled;
}

describe("UnitWithdrawForm — 输入段", () => {
  it("目的地址与金额都合法前 Continue 恒禁用", () => {
    renderForm();
    expect(isDisabled("unit-withdraw-continue")).toBe(true);

    fireEvent.change(screen.getByTestId("unit-withdraw-destination"), {
      target: { value: VALID_BTC_DESTINATION },
    });
    expect(isDisabled("unit-withdraw-continue")).toBe(true);

    fireEvent.change(screen.getByTestId("unit-withdraw-amount-input"), {
      target: { value: "0.001" },
    });
    expect(isDisabled("unit-withdraw-continue")).toBe(false);
  });

  it("格式非法的目的地址（如 EVM 地址填进 BTC 链）显示行内错误并禁用 Continue", () => {
    renderForm();
    fireEvent.change(screen.getByTestId("unit-withdraw-destination"), {
      target: { value: "0x0000000000000000000000000000000000dEaD" },
    });
    fireEvent.change(screen.getByTestId("unit-withdraw-amount-input"), {
      target: { value: "0.001" },
    });

    expect(screen.getByText("Enter a valid Bitcoin address")).toBeTruthy();
    expect(isDisabled("unit-withdraw-continue")).toBe(true);
  });

  it("金额超出可用余额禁用 Continue 并显示行内错误", () => {
    renderForm();
    fireEvent.change(screen.getByTestId("unit-withdraw-destination"), {
      target: { value: VALID_BTC_DESTINATION },
    });
    fireEvent.change(screen.getByTestId("unit-withdraw-amount-input"), {
      target: { value: "10" },
    });

    expect(screen.getByText("Amount exceeds your available balance")).toBeTruthy();
    expect(isDisabled("unit-withdraw-continue")).toBe(true);
  });

  it("点 Continue 前不会请求 protocol address（随打字也不打 Unit）", () => {
    renderForm();
    fireEvent.change(screen.getByTestId("unit-withdraw-destination"), {
      target: { value: VALID_BTC_DESTINATION },
    });
    fireEvent.change(screen.getByTestId("unit-withdraw-amount-input"), {
      target: { value: "0.001" },
    });
    expect(mocks.unitGen).not.toHaveBeenCalled();
  });

  // SIGLA-924：Unit 提现是单向 spotSend，低于最小额签出去就收不回——签名前拦下（与 mobile 同一校验）。
  it("低于 capability 最小额：行内报错并禁用 Continue", () => {
    renderForm();
    fireEvent.change(screen.getByTestId("unit-withdraw-destination"), {
      target: { value: VALID_BTC_DESTINATION },
    });
    fireEvent.change(screen.getByTestId("unit-withdraw-amount-input"), {
      target: { value: "0.0002" },
    });

    expect(screen.getByText("Minimum withdrawal is 0.0003 BTC")).toBeTruthy();
    expect(isDisabled("unit-withdraw-continue")).toBe(true);
  });

  it("本网络找不到该 wrapped token：给不可用态，不铺表单", () => {
    mocks.spotAsset = null;
    mocks.unsupported = true;
    renderForm();

    expect(screen.getByTestId("unit-withdraw-asset-unsupported").textContent).toBe(
      "BTC withdrawals are not available on this network yet.",
    );
    expect(screen.queryByTestId("unit-withdraw-continue")).toBeNull();
    expect(screen.getByTestId("unit-withdraw-network")).toBeTruthy();
  });

  it("ZEC 提现提示只收 transparent 地址（HL 官方同句）；其余链不提示", () => {
    renderForm(vi.fn(), {
      ...CAPABILITY,
      id: "unit-withdraw:ZEC:zcash",
      asset: "ZEC",
      chain: { id: "zcash", label: "Zcash" },
    });
    expect(screen.getByTestId("unit-withdraw-destination-notice")).toBeTruthy();
    cleanup();

    renderForm();
    expect(screen.queryByTestId("unit-withdraw-destination-notice")).toBeNull();
  });
});

// SIGLA-891：余额快照未就绪 ≠ 余额 0。
describe("UnitWithdrawForm — 余额就绪态", () => {
  function fillValid(amount: string): void {
    fireEvent.change(screen.getByTestId("unit-withdraw-destination"), {
      target: { value: VALID_BTC_DESTINATION },
    });
    fireEvent.change(screen.getByTestId("unit-withdraw-amount-input"), {
      target: { value: amount },
    });
  }

  it("加载中：不显示 0 available、不报超余额、Continue 禁用", () => {
    mocks.spotTotal = "0";
    mocks.balanceStatus = "loading";
    renderForm();
    fillValid("0.01");

    expect(screen.queryByText(/available/)).toBeNull();
    expect(screen.queryByText("Amount exceeds your available balance")).toBeNull();
    expect(screen.getByTestId("unit-withdraw-balance-loading")).toBeTruthy();
    expect(isDisabled("unit-withdraw-continue")).toBe(true);
  });

  it("读失败：给可重试的不可用态、不铺金额表单；Retry 刷 spot 账户", async () => {
    mocks.spotTotal = "0";
    mocks.balanceStatus = "unavailable";
    // 余额读模型（`useUnitWithdrawSpotAsset`）在本文件被替身，替它持有账户 feed：回读只对在订地址生效。
    const release = spotRuntime.accountFeed.retain(MASTER);
    await waitFor(() => expect(mocks.spotClearinghouseState).toHaveBeenCalledTimes(1));
    mocks.spotClearinghouseState.mockClear();
    renderForm();

    expect(screen.getByTestId("unit-withdraw-balance-unavailable").textContent).toBe(
      "Your balances could not be loaded, so withdrawals are paused. Try again.",
    );
    expect(screen.queryByTestId("unit-withdraw-amount-input")).toBeNull();
    expect(screen.queryByTestId("unit-withdraw-continue")).toBeNull();

    fireEvent.click(screen.getByTestId("unit-withdraw-balance-retry"));
    await waitFor(() => expect(mocks.spotClearinghouseState).toHaveBeenCalledTimes(1));
    release();
  });

  it("真 0（快照已到、无持仓）仍显示 0 available 并报超余额", () => {
    mocks.spotTotal = "0";
    mocks.balanceStatus = "ready";
    renderForm();
    fillValid("0.01");

    expect(screen.getByText(/0\.00000000\s+BTC\s+available/)).toBeTruthy();
    expect(screen.getByText("Amount exceeds your available balance")).toBeTruthy();
    expect(isDisabled("unit-withdraw-continue")).toBe(true);
  });
});

describe("UnitWithdrawForm — 确认段", () => {
  function goToConfirm(onDone = vi.fn()) {
    renderForm(onDone);
    fireEvent.change(screen.getByTestId("unit-withdraw-destination"), {
      target: { value: VALID_BTC_DESTINATION },
    });
    fireEvent.change(screen.getByTestId("unit-withdraw-amount-input"), {
      target: { value: "0.001" },
    });
    fireEvent.click(screen.getByTestId("unit-withdraw-continue"));
    return { onDone };
  }

  /** Unit 回出可用 protocol address，等到确认段的提交按钮可点。 */
  async function goToReadyConfirm(onDone = vi.fn()) {
    mocks.unitGen.mockImplementation(() =>
      unitGenResponse({ address: PROTOCOL_ADDRESS, status: "OK" }),
    );
    goToConfirm(onDone);
    await waitFor(() => expect(isDisabled("unit-withdraw-confirm-submit")).toBe(false));
    return { onDone };
  }

  it("Continue 后进入确认段并对着已格式校验的目的地址反查 protocol address", async () => {
    goToConfirm();
    await waitFor(() => expect(mocks.unitGen).toHaveBeenCalledTimes(1));
    expect(mocks.unitGen.mock.calls[0]![1]).toEqual(UNIT_GEN_REQUEST);
  });

  it("解析 protocol address 中 ⇒ loading，提交按钮禁用（protocolAddress 尚未确定）", () => {
    goToConfirm();
    expect(screen.getByTestId("unit-withdraw-address-loading")).toBeTruthy();
    expect(isDisabled("unit-withdraw-confirm-submit")).toBe(true);
  });

  it("/gen 响应不可用（status 非 OK / 地址为空 / 读失败）⇒ 展示不可用提示，提交禁用且零 wire（ADR-0146）", async () => {
    mocks.unitGen.mockImplementation(() =>
      unitGenResponse({ address: PROTOCOL_ADDRESS, status: "ERROR" }),
    );
    goToConfirm();
    await screen.findByTestId("unit-withdraw-address-unavailable");
    expect(isDisabled("unit-withdraw-confirm-submit")).toBe(true);

    fireEvent.click(screen.getByTestId("unit-withdraw-confirm-submit"));
    expect(mocks.spotSend).not.toHaveBeenCalled();
  });

  it("拿到 protocol address（直接信 Unit 返回值，ADR-0146）⇒ 展示资产/数量/目的链/目的地址供复核，点击才真正提交", async () => {
    await goToReadyConfirm();

    expect(screen.getByText("Bitcoin")).toBeTruthy();
    expect(screen.getByText(VALID_BTC_DESTINATION)).toBeTruthy();
    expect(mocks.spotSend).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("unit-withdraw-confirm-submit"));
    // 收款方是 Unit 返回的 protocol address，金额是签名精度量化后的那个数
    await waitFor(() =>
      expect(mocks.spotSend).toHaveBeenCalledWith(
        expect.objectContaining({ destination: PROTOCOL_ADDRESS, amount: "0.001" }),
      ),
    );
  });

  it("Back 回到输入段并重置提交态", async () => {
    // 钱包拒签（确定没发出）⇒ 确认段原地报错；Back 后再进确认段，上一笔的失败不残留
    mocks.spotSend.mockImplementation(() =>
      Promise.reject(Object.assign(new Error("User rejected"), { code: 4001 })),
    );
    await goToReadyConfirm();
    fireEvent.click(screen.getByTestId("unit-withdraw-confirm-submit"));
    await screen.findByText("Request rejected in your wallet");

    fireEvent.click(screen.getByTestId("unit-withdraw-back"));
    expect(screen.getByTestId("unit-withdraw-form")).toBeTruthy();

    fireEvent.click(screen.getByTestId("unit-withdraw-continue"));
    expect(screen.getByTestId("unit-withdraw-confirm")).toBeTruthy();
    expect(screen.queryByText("Request rejected in your wallet")).toBeNull();
  });

  it("提交成功展示完成态，点击 Done 回调宿主", async () => {
    const { onDone } = await goToReadyConfirm();
    fireEvent.click(screen.getByTestId("unit-withdraw-confirm-submit"));

    fireEvent.click(await screen.findByTestId("unit-withdraw-done"));
    expect(onDone).toHaveBeenCalled();
  });

  it("落地口径为 unknown 时展示阻断态，不给「再试一次」", async () => {
    // 无法归类的写失败 fail closed 到 ambiguous（可能已出账）
    mocks.spotSend.mockImplementation(() => Promise.reject(new Error("network blip")));
    await goToReadyConfirm();
    fireEvent.click(screen.getByTestId("unit-withdraw-confirm-submit"));

    await screen.findByTestId("unit-withdraw-unknown");
    expect(screen.queryByTestId("unit-withdraw-confirm-submit")).toBeNull();
  });
});
