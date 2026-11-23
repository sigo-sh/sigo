// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import {
  createTestFundsRuntime,
  depositFlowKey,
  depositFlowStore,
  resetFundsStores,
  TestFundsProvider,
  withdrawalFlowKey,
  withdrawalFlowStore,
} from "@sigla/funds/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import { bindPlatformRuntime, platformRuntime } from "@/boot/platformRuntime";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { DepositDialogHost } from "./DepositDialogHost";

// 宿主的读（充提 hook）需要 React Query context 与平台 runtime（ADR-0323 §3，绑壳的同一实例）。
// 不抽成包装组件：React Compiler 会把包装组件的子元素 memo 住，rerender 断言会假绿。
// 真 `useDepositSession` / `useEmbeddedAutoDeposit` 跑在：测试账户会话（`TestAccountProvider`，账户模式 =
// 假 HL `userAbstraction`）+ 测试 funds runtime（钱包余额 / 账本 / 来源回执替身 + io 读口替身：usdcRouting `/info`、
// Unit 报价表 / 充值地址 / 操作列表；USDT 兑换的 LI.FI 报价与 Arbitrum 链端口）。真 `useUsdtSwapDeposit` 的 deposit 腿
// 照旧经 master 钱包的 EIP-1193 provider（`getEthereumProvider` 替身）。
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const renderHostUnderTest = () => (
  <QueryClientProvider client={queryClient}>
    <RuntimeRegistryProvider
      create={() => [
        bindPlatformRuntime(),
        // HyperEVM route 资产解析（SIGLA-875）读 Spot 元数据：fake runtime 默认空 tokens，
        // `useHyperEvmUsdcAsset` 稳定回 null（该 route 不发布，零回归既有断言）。
        bindRuntime(spotRuntimeSlot, createTestSpotRuntime()),
        // 读源端口（useFundsAccountSources）的 perps 账户读：充值方向不读账户摘要（demand 恒 idle），
        // 空 fake runtime 只为真 hook 与写后回读（`useRefreshPerpsAccounts`）有 runtime 可解析。
        bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime()),
      ]}
    >
      <TestAccountProvider
        account={mocks.walletAddress as Address | null}
        custody={mocks.custody}
        platform={platformRuntime}
        accountMode={{ info: { userAbstraction } }}
      >
        <TestFundsProvider queryClient={queryClient} runtime={fundsRuntime}>
          <DepositDialogHost />
        </TestFundsProvider>
      </TestAccountProvider>
    </RuntimeRegistryProvider>
  </QueryClientProvider>
);

const MASTER = "0x1111111111111111111111111111111111111111" as Address;

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  /** master 钱包托管形态：`local` 静默签名 ⇒ 地址 + 自动桥；`phone` 签不了链上交易 ⇒ USDC 交接态。 */
  custody: "local" as "local" | "phone",
  abstractionMode: "default" as string,
  open: true,
  walletAddress: "0x1111111111111111111111111111111111111111" as string | null,
  /** 自动桥签名用的 EIP-1193 provider；缺省拒绝（测试里不该真签名）。 */
  getEthereumProvider: vi.fn<() => Promise<unknown>>(),
  // 自动桥轮询的钱包余额（测试 funds runtime 读口）。
  walletUsdc: "0",
  walletEth: "0",
  // io 读口替身的应答：usdcRouting（wire 字面量，缺省两向 Legacy）、Unit 报价表（按 quoteKey）/ 充值地址
  // （null = 一直不回）。
  usdcRouting: { depositRoute: "bridge", withdrawalRoute: "bridge" } as {
    depositRoute: string | null;
    withdrawalRoute: string | null;
  },
  usdcRoutingPending: false,
  unitQuotes: {} as Record<
    string,
    { depositFee: string; withdrawalFee: string; depositEta: string; withdrawalEta: string }
  >,
  unitAddress: null as { address: string; status: string } | null,
  // USDT 兑换：LI.FI 报价读口（缺省回 9.97 / 最少 9.92 的报价）与 Arbitrum 链端口（余额 / allowance / approve /
  // swap / 回执 / 钱包 USDC 余额）。
  usdtQuote: vi.fn<(params: { fromAmountUnits: bigint }) => Promise<unknown>>(),
  usdtChain: {
    readUsdtBalance: vi.fn<() => Promise<BigNumber>>(),
    readUsdcBalance: vi.fn<() => Promise<BigNumber>>(),
    readAllowance: vi.fn<(spender: string) => Promise<bigint>>(),
    sendApprove: vi.fn<(spender: string, units: bigint) => Promise<`0x${string}`>>(),
    sendSwap: vi.fn<(transaction: unknown) => Promise<`0x${string}`>>(),
    waitForReceipt: vi.fn<(hash: string) => Promise<"success" | "reverted">>(),
  },
}));

vi.mock("@/pages/settings/useSwitchNetwork", () => ({
  useSwitchNetwork: () => {
    throw new Error("Deposit 表单不得消费全局环境切换能力");
  },
}));
vi.mock("@/platform/auth", () => ({
  useHyperliquidAuth: () => ({
    state: mocks.walletAddress === null ? { kind: "SignedOut" } : { kind: "Ready" },
    masterWallet:
      mocks.walletAddress === null
        ? null
        : {
            address: mocks.walletAddress,
            custody: mocks.custody,
            label: "Local",
            getEthereumProvider: mocks.getEthereumProvider,
            switchChain: () => Promise.resolve(),
          },
    refreshError: null,
  }),
  useOpenLoginDialog: () => vi.fn(),
}));
vi.mock("@/platform/shell/fundingDialogStore", () => ({
  useCloseFundingDialog: () => mocks.close,
  useFundingDialogOpen: () => mocks.open,
}));

/** 账户模式走真 `useAccountMode`：决定入账目的地（分离账户落 Perp / Spot、统一账户落 Unified）。 */
function userAbstraction() {
  return Promise.resolve(mocks.abstractionMode as never);
}

let fundsRuntime = createTestFundsRuntime();

const never = () => new Promise<never>(() => undefined);

/** LI.FI Diamond（approve spender 与 swap 交易目标，`usdtSwapConfig` 钉死）。 */
const LIFI_DIAMOND = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE";
const SWAP_TX = `0x${"ab".repeat(32)}` as const;

/** 已过 ACL 的 LI.FI 报价（domain 形态）：输入额随请求，预计到手 9.97 / 最少 9.92 USDC。 */
function usdtQuote({ fromAmountUnits }: { fromAmountUnits: bigint }) {
  return {
    fromAmountUnits,
    toAmountUsdc: "9.97",
    toAmountMinUsdc: "9.92",
    slippage: "0.005",
    approvalAddress: LIFI_DIAMOND,
    transaction: { to: LIFI_DIAMOND, data: "0x00", chainId: 42161, gas: null },
  };
}

beforeEach(() => {
  queryClient.clear();
  resetFundsStores();
  // jsdom 缺 Radix Select 依赖的 pointer capture / scrollIntoView（切资产要开 Asset 下拉）
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  mocks.close.mockReset();
  mocks.custody = "local";
  mocks.abstractionMode = "default";
  mocks.open = true;
  mocks.walletAddress = MASTER;
  mocks.getEthereumProvider.mockReset();
  mocks.getEthereumProvider.mockImplementation(() =>
    Promise.reject(new Error("测试里不该真签名：未摆 EIP-1193 provider")),
  );
  mocks.walletUsdc = "0";
  mocks.walletEth = "0";
  mocks.usdcRouting = { depositRoute: "bridge", withdrawalRoute: "bridge" };
  mocks.usdcRoutingPending = false;
  mocks.unitQuotes = {};
  mocks.unitAddress = null;
  mocks.usdtQuote.mockReset();
  mocks.usdtQuote.mockImplementation((params) => Promise.resolve(usdtQuote(params)));
  const chain = mocks.usdtChain;
  chain.readUsdtBalance.mockReset();
  chain.readUsdtBalance.mockResolvedValue(new BigNumber("20"));
  chain.readUsdcBalance.mockReset();
  chain.readUsdcBalance.mockResolvedValue(new BigNumber("0"));
  chain.readAllowance.mockReset();
  chain.readAllowance.mockResolvedValue(0n);
  chain.sendApprove.mockReset();
  chain.sendApprove.mockImplementation(never);
  chain.sendSwap.mockReset();
  chain.sendSwap.mockImplementation(never);
  chain.waitForReceipt.mockReset();
  chain.waitForReceipt.mockResolvedValue("success");
  fundsRuntime = createTestFundsRuntime({
    io: {
      readWalletUsdcBalance: () => Promise.resolve(new BigNumber(mocks.walletUsdc)),
      readWalletNativeBalance: () => Promise.resolve(new BigNumber(mocks.walletEth)),
      // CCTP 充值费（Circle）未摆 ⇒ 读失败（fee source 失败用例）。
      readUsdcRouting: () =>
        mocks.usdcRoutingPending ? never() : Promise.resolve(mocks.usdcRouting),
      readUnitVendorQuotes: () =>
        Promise.resolve({ quotes: new Map(Object.entries(mocks.unitQuotes)) }),
      readUnitGeneratedAddress: () =>
        mocks.unitAddress === null ? never() : Promise.resolve(mocks.unitAddress),
      readUnitOperations: () => Promise.resolve([]),
      readUsdtSwapQuote: (params) => mocks.usdtQuote(params) as never,
      usdtSwapChain: {
        readUsdtBalance: () => chain.readUsdtBalance(),
        readUsdcBalance: () => chain.readUsdcBalance(),
        readAllowance: (spender) => chain.readAllowance(spender),
        sendApprove: (spender, units) => chain.sendApprove(spender, units),
        sendSwap: (transaction) => chain.sendSwap(transaction),
        waitForReceipt: (hash) => chain.waitForReceipt(hash),
      },
    },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/**
 * 自动桥是否在轮询：轮询开着时 `useEmbeddedAutoDeposit` 挂着按钱包地址取 ETH 余额的查询观察者
 * （关着时地址为 null）。原生 ETH 余额只有自动桥读，口径唯一。
 */
function autoBridgePolling(): boolean {
  return queryClient
    .getQueryCache()
    .findAll({ queryKey: ["wallet-native-balance"] })
    .some((query) => query.queryKey[2] != null && query.getObserversCount() > 0);
}

/** 等 usdcRouting 读完、embedded 充值卡铺出来（读完前只铺骨架）。 */
async function findEmbeddedForm(): Promise<HTMLElement> {
  return screen.findByTestId("deposit-embedded");
}

/** 从 Asset 下拉切到某个资产（默认首项恒是 first-party USDC）。 */
async function selectAsset(user: ReturnType<typeof userEvent.setup>, symbol: string) {
  await user.click(await screen.findByRole("combobox", { name: "Asset" }));
  await user.click(await screen.findByRole("option", { name: new RegExp(symbol) }));
}

const TX = "0x99578c8c33468946e8b0da80a4acd535258f4cf75b610f457182c910518cc67f";

type DepositIntent = Parameters<ReturnType<typeof depositFlowStore.getState>["begin"]>[1];

/** 外部钱包签发的 Legacy 充值（1234.5 USDC，Arbitrum 来源）。 */
const WALLET_INTENT: DepositIntent = {
  amount: "1234.5",
  asset: "USDC",
  sourceNetwork: "arbitrum",
  routeId: "legacy-bridge",
  origin: "wallet",
  maxFeeUsdc: "0",
  coreSystemAddress: null,
};

function flowKey(): string {
  return depositFlowKey(platformRuntime.network.getCurrentNetwork(), MASTER);
}

function storedFlow() {
  return depositFlowStore.getState().flows[flowKey()];
}

/**
 * 经真 store 摆一条已上链的 Deposit Flow（生产由提交编排写入）：`credited` 给账本实到额，
 * `reverted` = 来源 tx 回滚。
 */
function seedDeposit(
  intent: Partial<DepositIntent> = {},
  outcome: {
    readonly txHash?: `0x${string}`;
    readonly submittedAgoMs?: number;
    readonly credited?: string;
    readonly reverted?: boolean;
  } = {},
): void {
  const key = flowKey();
  const store = depositFlowStore.getState();
  store.recordSubmitted(
    key,
    { ...WALLET_INTENT, ...intent },
    { txHash: outcome.txHash ?? TX, submittedAt: Date.now() - (outcome.submittedAgoMs ?? 0) },
  );
  if (outcome.credited !== undefined) {
    store.dispatch(key, {
      type: "credited",
      credit: { ledgerHash: "0xledger", amount: outcome.credited, time: Date.now() },
    });
  }
  if (outcome.reverted) store.dispatch(key, { type: "sourceReverted" });
}

/** Arbitrum 路线 `crediting` 超过「较慢」阈值（3 min）的时长。 */
const SLOW_AGO_MS = 180_000 + 1_000;

describe("DepositDialogHost Deposit Flow 阶段页（ADR-0155）", () => {
  it("签名成功 ⇒ 表单自动换成入账中页", async () => {
    depositFlowStore.getState().begin(flowKey(), WALLET_INTENT);
    render(renderHostUnderTest());
    // 签名中由表单承载（会话 view 排除 signing）
    await findEmbeddedForm();

    act(() =>
      depositFlowStore
        .getState()
        .dispatch(flowKey(), { type: "submitted", txHash: TX, submittedAt: Date.now() }),
    );

    expect(screen.getByTestId("deposit-flow-crediting")).toBeTruthy();
  });

  it("入账中：金额卡 + 路线标签 + 三步时间线，第一步挂 Arbitrum tx 链接", async () => {
    seedDeposit();
    render(renderHostUnderTest());

    expect(screen.getByTestId("deposit-flow-crediting")).toBeTruthy();
    expect(screen.getByText("1,234.5 USDC")).toBeTruthy();
    // 入账目的地按账户模式（分离账户 ⇒ Perp），账户模式读到前不定
    expect(await screen.findByText("Arbitrum → Perp account")).toBeTruthy();
    expect(screen.getByText("Sent on Arbitrum")).toBeTruthy();
    const txLink = screen.getByTestId("deposit-flow-tx-link") as HTMLAnchorElement;
    expect(txLink.href).toBe(`https://arbiscan.io/tx/${TX}`);
    expect(txLink.textContent).toContain("0x9957…c67f");
    expect(screen.getByText("Crediting to Perp account")).toBeTruthy();
    expect(screen.getByText("Usually about 1 minute")).toBeTruthy();
    expect(screen.getByTestId("deposit-flow-step-ready").dataset["state"]).toBe("todo");
    expect(screen.queryByTestId("deposit-amount-input")).toBeNull();

    fireEvent.click(screen.getByTestId("deposit-flow-close"));
    expect(mocks.close).toHaveBeenCalledTimes(1);
    // 关弹窗不结束 Flow
    expect(storedFlow()?.stage).toBe("crediting");
  });

  it("入账目的地按账户模式：统一余额模式显示对应余额类别", async () => {
    mocks.abstractionMode = "unifiedAccount";
    seedDeposit();
    render(renderHostUnderTest());

    expect(await screen.findByText("Arbitrum → Unified Account")).toBeTruthy();
    expect(screen.getByText("Crediting to Unified Account")).toBeTruthy();
  });

  it("较慢：时间线第二步转警示 + 区块浏览器链接，仍在等待", () => {
    seedDeposit({}, { submittedAgoMs: SLOW_AGO_MS });
    render(renderHostUnderTest());

    expect(screen.getByTestId("deposit-flow-slow")).toBeTruthy();
    expect(screen.getByText("Taking longer than usual")).toBeTruthy();
    expect(
      screen.getByText("The bridge is busy. Your funds are safe and will arrive."),
    ).toBeTruthy();
    const explorer = screen.getByTestId("deposit-flow-explorer-link") as HTMLAnchorElement;
    expect(explorer.href).toBe(`https://arbiscan.io/tx/${TX}`);
    expect(screen.getByTestId("deposit-flow-step-crediting").dataset["state"]).toBe("active");
  });

  it("已到账：对勾 + Amount（账本实际到账额）/ Route / Transaction 汇总", async () => {
    seedDeposit({ routeId: "cctp", amount: "6", maxFeeUsdc: "0.2" }, { credited: "5.8" });
    render(renderHostUnderTest());

    expect(screen.getByText("Deposit received")).toBeTruthy();
    expect(
      await screen.findByText("Funds are in your Perp account and ready to trade."),
    ).toBeTruthy();
    expect(screen.getByTestId("deposit-flow-summary-amount").textContent).toBe("5.8 USDC");
    expect(screen.getByText("Arbitrum → Perp account")).toBeTruthy();
    expect((screen.getByTestId("deposit-flow-summary-tx-link") as HTMLAnchorElement).href).toBe(
      `https://arbiscan.io/tx/${TX}`,
    );
  });

  it("「Start trading」结束 Flow 并关闭弹窗", () => {
    seedDeposit({}, { credited: "1234.5" });
    render(renderHostUnderTest());

    fireEvent.click(screen.getByRole("button", { name: "Start trading" }));
    expect(storedFlow()).toBeUndefined();
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });

  it("「Deposit more」结束 Flow 并回到空表单，不关弹窗", async () => {
    seedDeposit({}, { credited: "1234.5" });
    render(renderHostUnderTest());

    fireEvent.click(screen.getByRole("button", { name: "Deposit more" }));
    expect(storedFlow()).toBeUndefined();
    expect(mocks.close).not.toHaveBeenCalled();

    expect(await findEmbeddedForm()).toBeTruthy();
  });

  it("来源 tx 回滚：失败页说明资金未动；「Try again」结束 Flow 回到表单，不关弹窗", async () => {
    seedDeposit({}, { reverted: true });
    render(renderHostUnderTest());

    expect(screen.getByTestId("deposit-flow-reverted")).toBeTruthy();
    expect(screen.getByText("Deposit failed")).toBeTruthy();
    expect(
      screen.getByText("The transaction reverted on Arbitrum. No funds were moved."),
    ).toBeTruthy();
    expect(screen.getByTestId("deposit-flow-reverted-tx-link").getAttribute("href")).toBe(
      `https://arbiscan.io/tx/${TX}`,
    );

    fireEvent.click(screen.getByTestId("deposit-flow-try-again"));
    expect(storedFlow()).toBeUndefined();
    expect(mocks.close).not.toHaveBeenCalled();
    expect(await findEmbeddedForm()).toBeTruthy();
  });

  it.each([
    ["crediting", "deposit-flow-crediting"],
    ["slow", "deposit-flow-slow"],
    ["credited", "deposit-flow-credited"],
  ] as const)(
    "有进行中的 Flow（%s）时从任何入口打开 Deposit ⇒ 进度页而不是新表单，防重复充值",
    (phase, testId) => {
      // 模拟用户关弹窗后再点 Deposit / toast：宿主以 open 重挂（mutation 早已 reset，只剩 Flow）。
      seedDeposit(
        {},
        {
          submittedAgoMs: phase === "slow" ? SLOW_AGO_MS : 0,
          ...(phase === "credited" ? { credited: "1234.5" } : {}),
        },
      );
      render(renderHostUnderTest());

      expect(screen.getByTestId(testId)).toBeTruthy();
      expect(screen.queryByTestId("deposit-embedded")).toBeNull();
      expect(screen.queryByPlaceholderText("0.00")).toBeNull();
      expect(screen.queryByTestId("deposit-submit")).toBeNull();
    },
  );
});

describe("DepositDialogHost 表单错误", () => {
  it("fee source 失败时 fail closed 并显示错误", async () => {
    // CCTP route 的 Circle 费率读失败（io 未摆 `readCctpDepositFee` ⇒ 一调即拒）
    mocks.usdcRouting = { depositRoute: "cctp", withdrawalRoute: "cctp" };

    render(renderHostUnderTest());
    // Circle 费率读落定为失败
    await waitFor(
      () =>
        expect(
          queryClient
            .getQueryCache()
            .findAll({ queryKey: ["cctp-deposit-fee", "cctp"] })
            .some((query) => query.state.status === "error"),
        ).toBe(true),
      { timeout: 10_000 },
    );

    expect(await screen.findByText("The funding request could not be completed.")).toBeTruthy();
  });

  it("把自动桥 deposit 的 gas 失败投影为安全可操作摘要", async () => {
    // 钱包到账 10 USDC（≥ Legacy 最低额）且有 gas ⇒ 自动桥发起；钱包报 gas 价被涨穿
    mocks.walletUsdc = "10";
    mocks.walletEth = "1";
    mocks.getEthereumProvider.mockImplementation(() =>
      Promise.reject(
        new Error(
          "max fee per gas less than block base fee: address 0x7FEA6971Eb1663623690Edbb779a05DD9440d824, maxFeePerGas: 20000000 baseFee: 20042000",
        ),
      ),
    );

    render(renderHostUnderTest());

    expect(
      await screen.findByText(
        "Network fees changed before submission. Submit the deposit again to refresh the gas estimate.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/0x7FEA|20000000|20042000/)).toBeNull();
    expect(mocks.close).not.toHaveBeenCalled();
  });
});

describe("DepositDialogHost capability fail closed", () => {
  it("默认发布集合只有 USDC——弹窗 Asset 下拉不凭空多出资产", async () => {
    render(renderHostUnderTest());

    await findEmbeddedForm();
    const asset = screen.getByRole("combobox", { name: "Asset" }) as HTMLButtonElement;
    expect(asset.textContent).toContain("USDC");
  });
});

/** 合法的 mainnet bech32 BTC 地址（Unit 返回的充值地址要过链系格式校验）。 */
const UNIT_BTC_ADDRESS = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const UNIT_BTC_QUOTES = {
  bitcoin: {
    depositFee: "0.00001",
    withdrawalFee: "0.00001",
    depositEta: "20m",
    withdrawalEta: "14m",
  },
};

/** 发布 Unit BTC 充值（mainnet 首发资产不含 BTC：本例打开该网络闸）。 */
function publishUnitBtc(): void {
  vi.spyOn(platformRuntime.network, "getFundingLaunchAssets").mockReturnValue(null);
  mocks.unitQuotes = UNIT_BTC_QUOTES;
}

describe("DepositDialogHost phone USDC 交接态（SIGLA-1800）", () => {
  it("不能签链上交易时 USDC 手动桥不渲染提交钮，改交接态；Asset 行仍在", async () => {
    mocks.custody = "phone";
    render(renderHostUnderTest());

    expect(await screen.findByTestId("deposit-phone-usdc-handoff")).toBeTruthy();
    expect(screen.getByTestId("phone-app-handoff")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Asset" })).toBeTruthy();
    expect(screen.queryByTestId("deposit-submit")).toBeNull();
  });

  it("phone 会话下 Unit 地址卡仍可用", async () => {
    const user = userEvent.setup();
    mocks.custody = "phone";
    publishUnitBtc();
    mocks.unitAddress = { address: UNIT_BTC_ADDRESS, status: "OK" };
    render(renderHostUnderTest());

    await screen.findByTestId("deposit-phone-usdc-handoff");
    await selectAsset(user, "BTC");

    expect(await screen.findByTestId("unit-deposit-address-card")).toBeTruthy();
    expect(screen.queryByTestId("deposit-phone-usdc-handoff")).toBeNull();
    expect(await screen.findByText(UNIT_BTC_ADDRESS)).toBeTruthy();
  });
});

describe("DepositDialogHost Unit 充值地址（SIGLA-873）", () => {
  beforeEach(() => {
    publishUnitBtc();
  });

  it("form=address 的 capability 走地址卡，不铺金额框", async () => {
    const user = userEvent.setup();
    render(renderHostUnderTest());
    await findEmbeddedForm();
    await selectAsset(user, "BTC");

    expect(await screen.findByTestId("unit-deposit-address-card")).toBeTruthy();
    expect(screen.queryByTestId("deposit-amount-input")).toBeNull();
    expect(screen.getByTestId("unit-deposit-address-loading")).toBeTruthy();
  });

  // 收款地址恒附 QR，不看钱包类型（ADR-0145 Addendum）：Unit 资产两种钱包都要从外链转入。
  it.each(["local", "phone"] as const)(
    "ready ⇒ 展示地址 + 复制 + 二维码（%s 钱包）",
    async (custody) => {
      const user = userEvent.setup();
      mocks.custody = custody;
      mocks.unitAddress = { address: UNIT_BTC_ADDRESS, status: "OK" };
      render(renderHostUnderTest());
      await selectAsset(user, "BTC");

      expect(await screen.findByText(UNIT_BTC_ADDRESS)).toBeTruthy();
      expect(screen.getByTestId("unit-deposit-address-copy")).toBeTruthy();
      expect(screen.getByTestId("deposit-address-qr")).toBeTruthy();
    },
  );

  it("unavailable ⇒ 不展示地址", async () => {
    const user = userEvent.setup();
    // Unit 响应自报失败
    mocks.unitAddress = { address: UNIT_BTC_ADDRESS, status: "ERROR" };
    render(renderHostUnderTest());
    await findEmbeddedForm();
    await selectAsset(user, "BTC");

    expect(await screen.findByTestId("unit-deposit-address-unavailable")).toBeTruthy();
    expect(screen.queryByTestId("unit-deposit-address-copy")).toBeNull();
  });

  it("地址会话内漂移（reason=changed）⇒ 不展示地址 / 二维码，给「地址变更」文案（SIGLA-1398 包 G）", async () => {
    const user = userEvent.setup();
    mocks.unitAddress = { address: UNIT_BTC_ADDRESS, status: "OK" };
    render(renderHostUnderTest());
    await findEmbeddedForm();
    await selectAsset(user, "BTC");
    await screen.findByText(UNIT_BTC_ADDRESS);

    // 同一会话里 Unit 再读回另一个地址
    mocks.unitAddress = { address: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq", status: "OK" };
    await act(() => queryClient.refetchQueries({ queryKey: ["funds", "unit-deposit-address"] }));

    await waitFor(() =>
      expect(screen.getByTestId("unit-deposit-address-unavailable").textContent).toContain(
        "The deposit address changed",
      ),
    );
    expect(screen.queryByTestId("unit-deposit-address-copy")).toBeNull();
    expect(screen.queryByTestId("deposit-address-qr")).toBeNull();
  });
});

describe("DepositDialogHost USDT 兑换充值（SIGLA-879）", () => {
  beforeEach(() => {
    // USDT 兑换充值放量前按白名单发布：本例按已放量处理
    vi.spyOn(platformRuntime.network, "isUsdtSwapEnabled").mockReturnValue(true);
    vi.spyOn(platformRuntime.network, "getUsdtSwapAllowlist").mockReturnValue(null);
  });

  /** 渲染并从 Asset 下拉切到 USDT（发布 `form=swap` 的 capability）。 */
  async function renderUsdt(): Promise<void> {
    const user = userEvent.setup();
    render(renderHostUnderTest());
    await findEmbeddedForm();
    await selectAsset(user, "USDT");
    await screen.findByTestId("deposit-usdt-swap");
  }

  function swapButton(): HTMLButtonElement {
    return screen.getByRole("button", { name: "Swap and Deposit" }) as HTMLButtonElement;
  }

  /** 输 10 USDT，等防抖后的 LI.FI 报价落地、提交钮可点。 */
  async function quoteTen(): Promise<void> {
    fireEvent.change(screen.getByPlaceholderText("0.00"), { target: { value: "10" } });
    await screen.findByText("≈ 9.97 USDC");
    await waitFor(() => expect(swapButton().disabled).toBe(false));
  }

  /** swap 上链确认、钱包 USDC 增量 9.95 到账，走到 deposit 腿。 */
  function swapSettlesWith9_95(): void {
    mocks.usdtChain.readAllowance.mockResolvedValue(10_000_000n);
    mocks.usdtChain.sendSwap.mockResolvedValue(SWAP_TX);
    mocks.usdtChain.readUsdcBalance
      .mockResolvedValueOnce(new BigNumber("0"))
      .mockResolvedValue(new BigNumber("9.95"));
  }

  it("form=swap ⇒ 兑换表单：展示预计到手 USDC 与滑点，提交走真兑换编排", async () => {
    await renderUsdt();
    await quoteTen();

    expect(screen.getByText("Arbitrum (Swap USDT for USDC)")).toBeTruthy();
    expect(screen.getByText("≈ 9.97 USDC")).toBeTruthy();
    expect(screen.getByText("9.92 USDC")).toBeTruthy();
    expect(screen.getByText("0.5%")).toBeTruthy();
    expect(screen.queryByTestId("deposit-amount-input")).toBeNull();

    fireEvent.click(swapButton());
    // 执行时重取新鲜 quote，allowance 不足 ⇒ 只批本笔精确额度给 LI.FI Diamond（ADR-0145 决策 5）。
    await waitFor(() =>
      expect(mocks.usdtChain.sendApprove).toHaveBeenCalledWith(LIFI_DIAMOND, 10_000_000n),
    );
    expect(mocks.usdtQuote).toHaveBeenCalledTimes(2);
    expect(mocks.usdtChain.sendApprove).toHaveBeenCalledTimes(1);
  });

  it("deposit 那一步上链后 ⇒ 渲染与其它路线同一条入账时间线，不再显示兑换表单", () => {
    seedDeposit({ amount: "9.95" });
    render(renderHostUnderTest());

    expect(screen.getByTestId("deposit-flow-crediting")).toBeTruthy();
    expect(screen.getByText("Sent on Arbitrum")).toBeTruthy();
    expect(screen.queryByTestId("deposit-usdt-swap")).toBeNull();
  });

  it("embedded 钱包选中 USDT ⇒ 停掉自动桥，免得与兑换的 deposit 腿抢同一笔 USDC", async () => {
    render(renderHostUnderTest());
    await findEmbeddedForm();
    await waitFor(() => expect(autoBridgePolling()).toBe(true));

    await selectAsset(userEvent.setup(), "USDT");
    await screen.findByTestId("deposit-usdt-swap");

    await waitFor(() => expect(autoBridgePolling()).toBe(false));
  });

  it("逐步展示 approve / swap / deposit 状态；流程动过钱包后锁住资产切换", async () => {
    // allowance 已够 ⇒ approve 跳过；swap 交易发出后钱包一直不回 ⇒ 停在 swap 进行中。
    mocks.usdtChain.readAllowance.mockResolvedValue(10_000_000n);
    await renderUsdt();
    await quoteTen();

    fireEvent.click(swapButton());

    await waitFor(() =>
      expect(screen.getByTestId("deposit-usdt-swap-step-swap").dataset["status"]).toBe("pending"),
    );
    expect(screen.getByTestId("deposit-usdt-swap-step-approve").dataset["status"]).toBe("skipped");
    expect(screen.getByTestId("deposit-usdt-swap-step-deposit").dataset["status"]).toBe("idle");
    expect(screen.getByText("Already approved")).toBeTruthy();
    expect(mocks.usdtChain.sendApprove).not.toHaveBeenCalled();
    expect((screen.getByRole("combobox", { name: "Asset" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("未开始时资产可切换", async () => {
    await renderUsdt();

    expect((screen.getByRole("combobox", { name: "Asset" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("deposit 可能已发出 ⇒ 让用户先核历史，不给重试也不给重兑换", async () => {
    swapSettlesWith9_95();
    // deposit 腿的钱包请求失败但不能证明没发出（传输中断类）⇒ 结果未确认。
    mocks.getEthereumProvider.mockImplementation(() =>
      Promise.reject(new Error("connection closed")),
    );
    await renderUsdt();
    await quoteTen();

    fireEvent.click(swapButton());

    expect(
      await screen.findByText(/Check your deposit history before depositing again\./),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry deposit" })).toBeNull();
    expect(swapButton().disabled).toBe(true);
  });

  it("swap 成功 deposit 失败 ⇒ 告知资金已是钱包 USDC，只给「重试充值」", async () => {
    swapSettlesWith9_95();
    // deposit 腿钱包拒签（EIP-1193 4001）⇒ 确定没发出，可单独重试 deposit。
    mocks.getEthereumProvider.mockImplementation(() =>
      Promise.reject(Object.assign(new Error("User rejected the request"), { code: 4001 })),
    );
    await renderUsdt();
    await quoteTen();

    fireEvent.click(swapButton());

    expect(
      await screen.findByText(
        "Swap completed — 9.95 USDC is now in your wallet. Retry the deposit to move it to Hyperliquid.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Request rejected in your wallet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Swap and Deposit" })).toBeNull();

    // 重试只重发 deposit 腿（再向钱包要一次 provider），不重走 swap。
    const depositAttempts = mocks.getEthereumProvider.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Retry deposit" }));
    await waitFor(() =>
      expect(mocks.getEthereumProvider.mock.calls.length).toBe(depositAttempts + 1),
    );
    expect(mocks.usdtChain.sendSwap).toHaveBeenCalledTimes(1);
  });

  it("quote 读不到 ⇒ 标注不可用且不给提交", async () => {
    mocks.usdtQuote.mockImplementation(() => Promise.reject(new Error("LI.FI unavailable")));
    await renderUsdt();
    fireEvent.change(screen.getByPlaceholderText("0.00"), { target: { value: "10" } });

    expect(await screen.findByText("Quote unavailable")).toBeTruthy();
    expect(swapButton().disabled).toBe(true);
  });
});

describe("DepositDialogHost — USDC route 未解析（usdcRouting 仍是 Legacy 占位）", () => {
  it("只铺骨架，不按占位 route 画表单", async () => {
    mocks.usdcRoutingPending = true;
    render(renderHostUnderTest());
    await act(async () => undefined);

    expect(screen.getByTestId("funding-form-skeleton")).toBeTruthy();
    expect(screen.queryByTestId("deposit-embedded")).toBeNull();
    expect(screen.queryByTestId("deposit-submit")).toBeNull();
  });

  it("embedded 钱包不启动自动桥——余额先回来会按占位 route 走错桥", async () => {
    mocks.usdcRoutingPending = true;
    render(renderHostUnderTest());
    await act(async () => undefined);

    expect(autoBridgePolling()).toBe(false);
  });

  it("route 解析后自动桥照常启用", async () => {
    render(renderHostUnderTest());

    await waitFor(() => expect(autoBridgePolling()).toBe(true));
  });
});

describe("DepositDialogHost — embedded 自动桥轮询生命周期（ADR-0155 决策 5，SIGLA-931）", () => {
  beforeEach(() => {
    // 真实 fundingDialogStore 的 close 与宿主的 setState 同批生效：下一次渲染即读到 open=false。
    mocks.close.mockImplementation(() => {
      mocks.open = false;
    });
  });

  it("从未打开过弹窗 ⇒ 不轮询", async () => {
    mocks.open = false;
    render(renderHostUnderTest());
    await act(async () => undefined);

    expect(autoBridgePolling()).toBe(false);
  });

  it("弹窗打开即开始轮询；关掉弹窗后继续，自动桥状态不被重置", async () => {
    const view = render(renderHostUnderTest());
    await waitFor(() => expect(autoBridgePolling()).toBe(true));

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(mocks.close).toHaveBeenCalledTimes(1);
    mocks.open = false;
    view.rerender(renderHostUnderTest());
    await act(async () => undefined);

    expect(autoBridgePolling()).toBe(true);
  });

  it("登出 ⇒ 停止轮询；重新登录后要再次打开弹窗才恢复", async () => {
    const view = render(renderHostUnderTest());
    await waitFor(() => expect(autoBridgePolling()).toBe(true));
    mocks.open = false;
    view.rerender(renderHostUnderTest());
    await act(async () => undefined);
    expect(autoBridgePolling()).toBe(true);

    mocks.walletAddress = null;
    view.rerender(renderHostUnderTest());
    await waitFor(() => expect(autoBridgePolling()).toBe(false));

    mocks.walletAddress = MASTER;
    view.rerender(renderHostUnderTest());
    await act(async () => undefined);
    expect(autoBridgePolling()).toBe(false);

    mocks.open = true;
    view.rerender(renderHostUnderTest());
    await waitFor(() => expect(autoBridgePolling()).toBe(true));
  });

  it("入账中：时间线第一步写「Received on Arbitrum」并链到自动桥的 bridge tx", () => {
    seedDeposit({ origin: "receive-address", amount: "12.5" });
    render(renderHostUnderTest());

    const step = screen.getByTestId("deposit-flow-step-sent");
    expect(step.textContent).toContain("Received on Arbitrum");
    expect(step.textContent).not.toContain("Sent on");
    const link = screen.getByTestId("deposit-flow-tx-link") as HTMLAnchorElement;
    expect(link.href).toBe(`https://arbiscan.io/tx/${TX}`);
  });

  it.each([
    ["crediting", false],
    ["slow", false],
    ["credited", true],
  ] as const)(
    "上一笔 Flow 为 %s 时自动桥启用 = %s（进行中不许新桥顶掉未到账的那条）",
    async (phase, enabled) => {
      seedDeposit(
        { origin: "receive-address", amount: "12.5" },
        {
          submittedAgoMs: phase === "slow" ? SLOW_AGO_MS : 0,
          ...(phase === "credited" ? { credited: "12.5" } : {}),
        },
      );
      render(renderHostUnderTest());

      if (enabled) await waitFor(() => expect(autoBridgePolling()).toBe(true));
      else {
        await act(async () => undefined);
        expect(autoBridgePolling()).toBe(false);
      }
    },
  );

  type WithdrawalEvent = Parameters<ReturnType<typeof withdrawalFlowStore.getState>["dispatch"]>[1];
  const accepted: WithdrawalEvent = {
    type: "accepted",
    amount: "5",
    signedNonce: "1",
    submittedAt: Date.now(),
  };
  it.each([
    [
      "confirming",
      [
        {
          type: "unconfirmed",
          signedNonce: "1",
          submittedAt: Date.now(),
          confirmingSince: Date.now(),
        },
      ],
    ],
    ["processing", [accepted]],
    [
      "arrived",
      [
        accepted,
        {
          type: "arrived",
          arrival: { txHash: TX, amount: "4.8", time: Date.now(), claimKey: `${TX}:0` },
        },
      ],
    ],
  ] as const satisfies ReadonlyArray<readonly [string, ReadonlyArray<WithdrawalEvent>]>)(
    "提现 Flow 为 %s ⇒ 自动桥停用，Flow 结束后恢复（提现到账的 USDC 不得被桥回，ADR-0160 决策 5）",
    async (_phase, events) => {
      const key = withdrawalFlowKey(platformRuntime.network.getCurrentNetwork(), MASTER);
      withdrawalFlowStore.getState().begin(key, {
        amount: "5",
        asset: "USDC",
        targetNetwork: "arbitrum",
        routeId: "cctp",
        master: MASTER,
        destination: MASTER,
        maxFeeUsdc: "0.2",
      });
      for (const event of events) withdrawalFlowStore.getState().dispatch(key, event);
      render(renderHostUnderTest());
      await act(async () => undefined);
      expect(autoBridgePolling()).toBe(false);

      act(() => withdrawalFlowStore.setState({ flows: {} }));
      await waitFor(() => expect(autoBridgePolling()).toBe(true));
    },
  );

  it("「Start trading」收尾自动桥：关弹窗后不再后台轮询", async () => {
    seedDeposit({ origin: "receive-address" }, { credited: "12.5" });
    const view = render(renderHostUnderTest());

    fireEvent.click(screen.getByRole("button", { name: "Start trading" }));
    expect(mocks.close).toHaveBeenCalledTimes(1);
    view.rerender(renderHostUnderTest());
    await act(async () => undefined);

    expect(autoBridgePolling()).toBe(false);
  });

  it("「Deposit more」弹窗开着接着等下一笔", async () => {
    seedDeposit({ origin: "receive-address" }, { credited: "12.5" });
    render(renderHostUnderTest());

    fireEvent.click(screen.getByRole("button", { name: "Deposit more" }));

    expect(await findEmbeddedForm()).toBeTruthy();
    await waitFor(() => expect(autoBridgePolling()).toBe(true));
  });

  it("签桥失败后关弹窗 ⇒ 收掉失败态并停轮询，下次打开重新武装重试", async () => {
    // 钱包到账够桥 ⇒ 自动桥发起；钱包拒绝 ⇒ 签桥失败态
    mocks.walletUsdc = "10";
    mocks.walletEth = "1";
    const view = render(renderHostUnderTest());
    await waitFor(() => expect(mocks.getEthereumProvider).toHaveBeenCalled());
    await screen.findByText("The funding request could not be completed.");

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(mocks.close).toHaveBeenCalledTimes(1);
    view.rerender(renderHostUnderTest());
    await waitFor(() => expect(autoBridgePolling()).toBe(false));

    // 重新打开：失败态已收掉，重新武装后轮询并再次发起
    mocks.getEthereumProvider.mockClear();
    mocks.open = true;
    view.rerender(renderHostUnderTest());
    await waitFor(() => expect(mocks.getEthereumProvider).toHaveBeenCalled());
  });
});

// ADR-0158：HyperEVM 入金并入 Deposit Flow，阶段页与 Arbitrum 同一套。
describe("DepositDialogHost HyperEVM Deposit Flow 阶段页（ADR-0158）", () => {
  const HYPEREVM_TX = "0xe32dde2da96950365d4984eb7d440abfc88053c15429797603bd09cc337991de";
  const HYPEREVM_INTENT: Partial<DepositIntent> = {
    sourceNetwork: "hyperevm",
    routeId: "hyperevm",
    amount: "1",
    coreSystemAddress: "0x2000000000000000000000000000000000000000",
  };

  it("入账中：路线写 HyperEVM → 入账目的地（分离账户落 Spot），预期时长按 route", async () => {
    seedDeposit(HYPEREVM_INTENT, { txHash: HYPEREVM_TX });
    render(renderHostUnderTest());

    expect(await screen.findByText("HyperEVM → Spot account")).toBeTruthy();
    expect(screen.getByText("Sent on HyperEVM")).toBeTruthy();
    expect(screen.getByText("Usually a few seconds")).toBeTruthy();
    expect(screen.getByTestId("deposit-flow-tx-link").getAttribute("href")).toBe(
      `https://hyperevmscan.io/tx/${HYPEREVM_TX}`,
    );
  });

  it("没有 HyperEVM 浏览器（testnet）⇒ 不渲染 tx 链接，不编造地址", () => {
    vi.spyOn(platformRuntime.network, "getCurrentNetwork").mockReturnValue("testnet");
    seedDeposit(HYPEREVM_INTENT, { txHash: HYPEREVM_TX });
    render(renderHostUnderTest());

    expect(screen.getByTestId("deposit-flow-crediting")).toBeTruthy();
    expect(screen.queryByTestId("deposit-flow-tx-link")).toBeNull();
  });

  it("已到账：汇总 Route 写 HyperEVM → 入账目的地", async () => {
    mocks.abstractionMode = "unifiedAccount";
    seedDeposit(HYPEREVM_INTENT, { txHash: HYPEREVM_TX, credited: "1.0" });
    render(renderHostUnderTest());

    expect(screen.getByTestId("deposit-flow-credited")).toBeTruthy();
    expect(await screen.findByText("HyperEVM → Unified Account")).toBeTruthy();
  });
});
