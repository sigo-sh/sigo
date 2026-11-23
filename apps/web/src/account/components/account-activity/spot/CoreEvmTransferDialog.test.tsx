// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestSessionWallet, TestAccountProvider } from "@sigla/account/testing";
import type { CoreEvmTransferAsset } from "@sigla/funds";
import {
  coreEvmTransferFlowKey,
  coreEvmTransferFlowStore,
  resetFundsStores,
  TestFundsProvider,
} from "@sigla/funds/testing";
import type { Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import type { CoreEvmTransferAssetOption } from "./coreEvmTransferAssetOptions";
import { CoreEvmTransferDialog } from "./CoreEvmTransferDialog";

// 真 `useCoreEvmTransfer` 跑在测试 funds runtime 上：HyperEVM 读口（余额 / gas）、提交前闸、HL exchange 写口
// （Spot→EVM `sendAsset`）与 master 钱包的 EIP-1193 provider（EVM→Spot 发交易）都是这里的替身；
// Flow 相位经真 `coreEvmTransferFlowStore` 的 `begin` / `dispatch` 摆。
const mocks = vi.hoisted(() => ({
  getBalance: vi.fn(),
  readContract: vi.fn(),
  getGasPrice: vi.fn(),
  estimateGas: vi.fn(),
  readGate: vi.fn(),
  simulateLinkedTransfer: vi.fn(),
  sendAsset: vi.fn(),
  sendTransaction: vi.fn(),
}));

const MASTER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;
const platform = createTestPlatformRuntime();
const HYPEREVM_CHAIN_ID = platform.network.getHyperEvmChainId();
/** 200k gas × 0.25 gwei = 0.00005 HYPE（Spot→EVM 官方固定 gas）。 */
const GAS_PRICE_WEI = 250_000_000n;
const HOUR = 3_600_000;

/** master 的 EIP-1193 替身：链 id 对齐 HyperEVM，发交易交给 `mocks.sendTransaction`。 */
const provider = {
  request: ({ method, params }: { method: string; params?: readonly unknown[] }) => {
    if (method === "eth_chainId") return Promise.resolve(`0x${HYPEREVM_CHAIN_ID.toString(16)}`);
    if (method === "eth_sendTransaction") return mocks.sendTransaction(params?.[0]);
    return Promise.reject(new Error(`unexpected ${method}`));
  },
};

const asset: CoreEvmTransferAsset = {
  name: "HYPE",
  displayName: "HYPE",
  tokenIndex: 150,
  tokenId: "0xhype",
  hyperliquidToken: "HYPE:0xhype",
  systemAddress: "0x2222222222222222222222222222222222222222",
  kind: "native",
  evmContractAddress: null,
  coreDepositWalletAddress: null,
  coreWeiDecimals: 8,
  evmWeiDecimals: 18,
  extraWeiDecimals: 10,
  transferableDecimals: 8,
};

const usdcAsset: CoreEvmTransferAsset = {
  name: "USDC",
  displayName: "USDC",
  tokenIndex: 0,
  tokenId: "0xusdc",
  hyperliquidToken: "USDC:0xusdc",
  systemAddress: "0x2000000000000000000000000000000000000000",
  kind: "coreDepositWallet",
  evmContractAddress: "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
  coreDepositWalletAddress: "0x6B9E773128f453f5c2C60935Ee2DE2CBc5390A24",
  coreWeiDecimals: 8,
  evmWeiDecimals: 6,
  extraWeiDecimals: -2,
  transferableDecimals: 6,
};

const hypeOption: CoreEvmTransferAssetOption = {
  asset,
  coin: "HYPE",
  coreBalance: new BigNumber("2"),
  spotUsdcValue: new BigNumber("4.87"),
  evmUsdcValue: new BigNumber("1.5"),
};
const usdcOption: CoreEvmTransferAssetOption = {
  asset: usdcAsset,
  coin: "USDC",
  coreBalance: new BigNumber("5"),
  spotUsdcValue: new BigNumber("5"),
  evmUsdcValue: null,
};

const purrAsset: CoreEvmTransferAsset = {
  ...asset,
  name: "PURR",
  displayName: "PURR",
  tokenIndex: 1,
  systemAddress: "0x2000000000000000000000000000000000000001",
  kind: "erc20",
  evmContractAddress: "0xa9056c15938f9aff34cd497c722ce33db0c2fd57",
  coreWeiDecimals: 5,
  extraWeiDecimals: 13,
  transferableDecimals: 5,
};
const purrOption: CoreEvmTransferAssetOption = {
  asset: purrAsset,
  coin: "PURR",
  coreBalance: new BigNumber("3"),
  spotUsdcValue: new BigNumber("13"),
  evmUsdcValue: null,
};

const SYSTEM_TX = "0x902f046167f065fd2f7e686c2fe22ab9ac38b91ca2429728df083f40eb821daf";
const EVM_TX = "0xb67b31e05308820d0f661216933e7faaeec4712de6b8f5a8ee5d10bd08400337";
const LEDGER_HASH = "0x57385bc606a9a53d58b2042d42c3aa00007373aba1acc40ffb010718c5ad7f27";

const FLOW_KEY = coreEvmTransferFlowKey(platform.network.getCurrentNetwork(), MASTER);

type FlowEvent = Parameters<ReturnType<typeof coreEvmTransferFlowStore.getState>["dispatch"]>[1];

/** 摆一笔 1 HYPE 的划转 Flow：`begin` 后依次派发 `events`（生产由提交编排 / 到账检测写入）。 */
function seedFlow(
  direction: "coreToEvm" | "evmToCore",
  events: (now: number) => readonly FlowEvent[],
) {
  const store = coreEvmTransferFlowStore.getState();
  store.begin(FLOW_KEY, {
    direction,
    asset: {
      name: "HYPE",
      displayName: "HYPE",
      tokenIndex: 150,
      kind: "native",
      systemAddress: "0x2222222222222222222222222222222222222222",
      linkedContract: null,
      evmWeiDecimals: 18,
    },
    amount: "1",
    master: MASTER,
  });
  for (const event of events(Date.now())) store.dispatch(FLOW_KEY, event);
}

const submitted = (submittedAt: number, evmTxHash: `0x${string}` | null = null): FlowEvent => ({
  type: "submitted",
  evmTxHash,
  submittedAt,
});
const matched = (txHash: string) => ({ txHash, time: Date.now(), claimKey: txHash });
const storedFlow = () => coreEvmTransferFlowStore.getState().flows[FLOW_KEY];

const onOpenChange = vi.fn();

function dialog(
  assetOptions: readonly CoreEvmTransferAssetOption[],
  initialAsset: CoreEvmTransferAssetOption,
  maskBalances?: boolean,
) {
  return (
    <TestAccountProvider
      account={MASTER}
      platform={platform}
      overrides={{ masterWallet: createTestSessionWallet(MASTER, "local", provider as never) }}
    >
      <TestFundsProvider
        io={{
          hyperEvm: {
            getBalance: mocks.getBalance,
            readContract: mocks.readContract,
            getGasPrice: mocks.getGasPrice,
            estimateGas: mocks.estimateGas,
          } as never,
          readHyperEvmWithdrawalGate: mocks.readGate,
          simulateLinkedTransfer: mocks.simulateLinkedTransfer,
          exchange: { sendAsset: mocks.sendAsset },
        }}
      >
        <CoreEvmTransferDialog
          initialAsset={initialAsset}
          assetOptions={assetOptions}
          coreHypeBalance={new BigNumber("2")}
          refreshCoreBalances={vi.fn().mockResolvedValue(undefined)}
          {...(maskBalances === undefined ? {} : { maskBalances })}
          open
          onOpenChange={onOpenChange}
        />
      </TestFundsProvider>
    </TestAccountProvider>
  );
}

function renderDialog(
  assetOptions: readonly CoreEvmTransferAssetOption[] = [hypeOption],
  initialAsset = hypeOption,
) {
  return render(dialog(assetOptions, initialAsset));
}

const confirmButton = () => screen.getByTestId("core-evm-transfer-confirm");

/** 等 gas 报价回来、提交按钮可点（校验要 gas 才放行）。 */
async function waitSubmittable() {
  await waitFor(() => expect(confirmButton()).not.toHaveProperty("disabled", true));
}

beforeEach(() => {
  resetFundsStores();
  // EVM 侧：2 HYPE（native 余额即 HYPE gas 余额）、ERC-20 / USDC balanceOf 2（6 位）。
  mocks.getBalance.mockResolvedValue(2n * 10n ** 18n);
  mocks.readContract.mockResolvedValue(2_000_000n);
  mocks.getGasPrice.mockResolvedValue(GAS_PRICE_WEI);
  mocks.estimateGas.mockResolvedValue(50_000n);
  mocks.readGate.mockResolvedValue({
    coreDepositWalletPaused: false,
    usdcPaused: false,
    recipientBlacklisted: false,
  });
  mocks.simulateLinkedTransfer.mockResolvedValue("clear");
  mocks.sendAsset.mockResolvedValue({ status: "ok" });
  // 钱包确认面一直不回：Flow 停在签名中。
  mocks.sendTransaction.mockImplementation(() => new Promise(() => undefined));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  resetFundsStores();
});

describe("CoreEvmTransferDialog", () => {
  it("锁定行 token，展示双向表单、源余额、MAX、gas 与目标网络", async () => {
    renderDialog();

    expect(screen.getByRole("dialog", { name: "Transfer EVM · Core" })).toBeTruthy();
    expect(screen.getByTestId("core-evm-transfer-route-from").textContent).toContain("HyperCore");
    expect(screen.getByTestId("core-evm-transfer-route-to").textContent).toContain("HyperEVM");
    await waitFor(() =>
      expect(screen.getByTestId("core-evm-transfer-gas").textContent).toBe("0.00005000 HYPE"),
    );
    expect(screen.getByText("2.00000000 HYPE available")).toBeTruthy();
    const quotes = mocks.getGasPrice.mock.calls.length;

    // Max = Core 余额 − Spot→EVM gas（HYPE native 自付 gas）。
    fireEvent.click(screen.getByRole("radio", { name: "Max" }));
    expect(screen.getByLabelText("Amount")).toHaveProperty("value", "1.99995");
    // 按新金额重新报价 Spot→EVM gas。
    await waitFor(() => expect(mocks.getGasPrice.mock.calls.length).toBeGreaterThan(quotes));
  });

  it("只有一个候选币时币种退化为只读文本", () => {
    renderDialog();
    // 头像圆内 2 个字母在前，再是符号。
    expect(screen.getByTestId("core-evm-transfer-coin").textContent).toBe("HYHYPE");
    expect(screen.getByTestId("core-evm-transfer-coin")).toHaveProperty("disabled", true);
  });

  it("换币种 = 换资产：内核按新 token 重挂、方向沿用用户已选、金额清空", () => {
    renderDialog([usdcOption, hypeOption], usdcOption);
    expect(screen.getByTestId("core-evm-transfer-coin").textContent).toBe("USUSDC");
    expect(screen.getByTestId("core-evm-transfer-route-from").textContent).toContain(
      "5.000000 USDC",
    );

    fireEvent.click(screen.getByRole("button", { name: "Switch direction" }));
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    fireEvent.keyDown(screen.getByTestId("core-evm-transfer-coin"), { key: "Enter" });
    fireEvent.click(screen.getByTestId("core-evm-transfer-coin-150"));

    expect(screen.getByTestId("core-evm-transfer-coin").textContent).toBe("HYHYPE");
    // 方向沿用 EVM→Spot：来源是 HyperEVM，目标侧的 Core 余额换成 HYPE 那一行。
    expect(screen.getByTestId("core-evm-transfer-route-from").textContent).toContain("HyperEVM");
    expect(screen.getByTestId("core-evm-transfer-route-to").textContent).toContain(
      "2.00000000 HYPE",
    );
    expect(screen.getByLabelText("Amount")).toHaveProperty("value", "");
  });

  it("切换方向后清金额，并提交 EVM→Spot 真写意图", async () => {
    renderDialog();
    const amount = screen.getByLabelText("Amount");
    fireEvent.change(amount, { target: { value: "0.1" } });
    fireEvent.click(screen.getByRole("button", { name: "Switch direction" }));
    expect(amount).toHaveProperty("value", "");

    fireEvent.change(amount, { target: { value: "0.1" } });
    await waitSubmittable();
    fireEvent.click(confirmButton());

    // HYPE native EVM→Spot = 向 system address 原生转账 0.1 HYPE，由 master 钱包在 HyperEVM 上发出。
    await waitFor(() =>
      expect(mocks.sendTransaction).toHaveBeenCalledWith(
        expect.objectContaining({
          from: MASTER,
          to: asset.systemAddress,
          value: `0x${(10n ** 17n).toString(16)}`,
        }),
      ),
    );
    expect(mocks.sendAsset).not.toHaveBeenCalled();
  });

  it("USDC 逐键超过 transferableDecimals 的那一位打不进，框值停在截断值，不挂 unrepresentable（SIGLA-1291）", async () => {
    const user = userEvent.setup();
    renderDialog([usdcOption], usdcOption);
    const amount = screen.getByLabelText("Amount");
    await user.click(amount);
    await user.type(amount, "0.1234567");

    expect(amount).toHaveProperty("value", "0.123456");
    expect(
      screen.queryByText(
        "Amount cannot be represented on both Core and EVM without burning a decimal tail",
      ),
    ).toBeNull();
    await waitSubmittable();
  });

  it("USDC 粘贴 1,000 去千分位整块接纳；粘贴 12（前后空格）整块拒收、框值不变", () => {
    renderDialog([usdcOption], usdcOption);
    const amount = screen.getByLabelText("Amount");

    fireEvent.change(amount, { target: { value: "1,000" } });
    expect(amount).toHaveProperty("value", "1000");

    fireEvent.change(amount, { target: { value: " 12 " } });
    expect(amount).toHaveProperty("value", "1000");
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
    [
      "linkedTransferReverts",
      "The token contract on HyperEVM would reject this transfer right now. Nothing was sent.",
    ],
  ])("提交前闸挡下（%s）时显示具体原因，不显示通用失败", async (block, text) => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    if (block === "linkedTransferReverts") {
      // 普通 ERC-20：模拟到账 system tx 的 `transfer` 会 revert。
      mocks.simulateLinkedTransfer.mockResolvedValue("reverts");
    } else if (block === "unreadable") {
      mocks.readGate.mockRejectedValue(new Error("eth_call failed"));
    } else {
      mocks.readGate.mockResolvedValue({
        coreDepositWalletPaused: block === "coreDepositWalletPaused",
        usdcPaused: block === "usdcPaused",
        recipientBlacklisted: block === "recipientBlacklisted",
      });
    }
    const option = block === "linkedTransferReverts" ? purrOption : usdcOption;
    renderDialog([option], option);
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1" } });
    await waitSubmittable();
    fireEvent.click(confirmButton());

    expect((await screen.findByRole("alert")).textContent).toBe(text);
    expect(
      screen.queryByText("Transfer failed. Nothing was sent — review balances and retry."),
    ).toBeNull();
    // 闸挡在签名之前：HL 写口没被调用，Flow 撤销。
    expect(mocks.sendAsset).not.toHaveBeenCalled();
    expect(storedFlow()).toBeUndefined();
  });

  it("ERC-20 Spot→EVM 提交前展示 HL Caveats 风险说明；HYPE 不展示", () => {
    renderDialog([purrOption, hypeOption], purrOption);
    expect(
      screen.getByText(/There are no guarantees about what the transfer call does/),
    ).toBeTruthy();
    cleanup();
    renderDialog();
    expect(screen.queryByText(/There are no guarantees/)).toBeNull();
  });

  it("Flow 已到账：以回执替换表单，HL 交易链接；Done 结束 Flow 并关闭、New transfer 结束 Flow 回到表单", () => {
    const arrivedEvmToCore = () =>
      seedFlow("evmToCore", (now) => [
        submitted(now, EVM_TX),
        { type: "evmTxConfirmed", status: "success" },
        { type: "arrived", arrival: matched(LEDGER_HASH) },
      ]);
    arrivedEvmToCore();
    renderDialog();

    expect(screen.getByText("1 HYPE arrived in your HyperCore Spot balance.")).toBeTruthy();
    expect(screen.getByTestId("core-evm-transfer-receipt-tx-link").getAttribute("href")).toBe(
      `https://app.hyperliquid-testnet.xyz/explorer/tx/${LEDGER_HASH}`,
    );
    expect(screen.queryByTestId("core-evm-transfer-confirm")).toBeNull();
    expect(screen.queryByLabelText("Amount")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(storedFlow()).toBeUndefined();
    expect(onOpenChange).toHaveBeenCalledWith(false);

    // 再摆一笔已到账：New transfer 同样结束 Flow，弹窗回到表单。
    act(arrivedEvmToCore);
    fireEvent.click(screen.getByRole("button", { name: "New transfer" }));
    expect(storedFlow()).toBeUndefined();
    expect(screen.getByLabelText("Amount")).toBeTruthy();
  });

  it("Spot→EVM 到账的 system tx 浏览器打不开：回执只给可复制的短 hash", () => {
    seedFlow("coreToEvm", (now) => [
      submitted(now),
      { type: "arrived", arrival: matched(SYSTEM_TX) },
    ]);
    renderDialog();
    expect(screen.getByText("1 HYPE arrived in your HyperEVM wallet.")).toBeTruthy();
    expect(screen.getByTestId("core-evm-transfer-tx-hash").textContent).toBe("0x902f…1daf");
  });

  it("处理中：重开弹窗看到进度而不是第二张表单；Close 不结束 Flow；过阈值可 Stop tracking", () => {
    seedFlow("coreToEvm", (now) => [submitted(now)]);
    const { unmount } = renderDialog();
    expect(screen.getByTestId("core-evm-transfer-flow-processing")).toBeTruthy();
    expect(screen.queryByLabelText("Amount")).toBeNull();
    expect(screen.queryByTestId("core-evm-transfer-flow-end-tracking")).toBeNull();
    fireEvent.click(screen.getByTestId("core-evm-transfer-flow-close"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(storedFlow()?.stage).toBe("processing");
    unmount();

    // 很久以前发出、仍没到账：较慢且过了结束跟踪阈值。
    resetFundsStores();
    seedFlow("coreToEvm", (now) => [submitted(now - HOUR)]);
    renderDialog();
    fireEvent.click(screen.getByTestId("core-evm-transfer-flow-end-tracking"));
    expect(storedFlow()).toBeUndefined();
  });

  it("EVM→Spot 交易 revert：确定失败、钱留在 HyperEVM", () => {
    seedFlow("evmToCore", (now) => [
      submitted(now, EVM_TX),
      { type: "evmTxConfirmed", status: "reverted" },
    ]);
    renderDialog();
    expect(screen.getByText("Transfer failed on HyperEVM")).toBeTruthy();
    expect(screen.getByTestId("core-evm-transfer-tx-hash").textContent).toBe("0xb67b…0337");
  });

  it("Spot→EVM 匹配到但代币合约会拒绝：不宣称成功，让用户核对余额", () => {
    seedFlow("coreToEvm", (now) => [
      submitted(now),
      { type: "arrivalHeld", arrival: matched(SYSTEM_TX) },
    ]);
    renderDialog();
    expect(screen.getByText("Transfer may have failed on HyperEVM")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(storedFlow()).toBeUndefined();
  });

  it("下拉每项显示当前方向来源侧估值，Spot→EVM 用 spotUsdcValue，切方向后随之变化", () => {
    renderDialog([hypeOption, usdcOption], hypeOption);
    const trigger = screen.getByTestId("core-evm-transfer-coin");
    fireEvent.keyDown(trigger, { key: "Enter" });

    expect(
      screen.getAllByTestId(/^core-evm-transfer-coin-\d+$/).map((item) => item.textContent),
    ).toEqual(["HYHYPE$4.87", "USUSDC$5.00"]);

    fireEvent.keyDown(trigger, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Switch direction" }));
    fireEvent.keyDown(trigger, { key: "Enter" });

    expect(
      screen.getAllByTestId(/^core-evm-transfer-coin-\d+$/).map((item) => item.textContent),
    ).toEqual(["HYHYPE$1.50", "USUSDC--"]);
  });

  it("Hide Balances 开启时下拉估值打码，触发器只显示选中的币名", () => {
    render(dialog([usdcOption, hypeOption], hypeOption, true));
    const trigger = screen.getByTestId("core-evm-transfer-coin");
    expect(trigger.textContent).toBe("HYHYPE");

    fireEvent.keyDown(trigger, { key: "Enter" });

    expect(
      screen.getByTestId(`core-evm-transfer-coin-${hypeOption.asset.tokenIndex}`).textContent,
    ).toBe("HYHYPE••••••");
  });
});
