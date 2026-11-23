// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import {
  createTestFundsRuntime,
  rememberWithdrawDestination,
  resetFundsStores,
  TestFundsProvider,
  withdrawalFlowKey,
  withdrawalFlowStore,
} from "@sigla/funds/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { AccountSummary, createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { spotRuntimeSlot, type SpotTokenMetadata } from "@sigla/spot";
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

import { WithdrawDialogHost } from "./WithdrawDialogHost";

// 宿主的读（充提 hook）需要 React Query context 与平台 runtime（ADR-0323 §3，绑壳的同一实例）。
// 不抽成包装组件：React Compiler 会把包装组件的子元素 memo 住，rerender 断言会假绿。
// 真 `useWithdrawSession` 跑在：测试账户会话（`TestAccountProvider`，账户模式 = 假 HL `userAbstraction`）+
// 测试 funds runtime（exchange 写口 / 制裁闸 / 账本替身 + io 读口替身：usdcRouting `/info` 与 Unit 报价表）。
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const renderHostUnderTest = () => (
  <QueryClientProvider client={queryClient}>
    <RuntimeRegistryProvider
      create={() => [
        bindPlatformRuntime(),
        // HyperEVM route 资产解析（SIGLA-875）读 Spot 元数据：真 hook 跑在 fake runtime 上。
        bindRuntime(spotRuntimeSlot, createTestSpotRuntime({ tokens: mocks.spotTokens })),
        bindRuntime(perpsRuntimeSlot, createPerpsRuntime()),
      ]}
    >
      <TestAccountProvider
        account={MASTER}
        custody={mocks.custody}
        platform={platformRuntime}
        accountMode={{ info: { userAbstraction } }}
      >
        <TestFundsProvider queryClient={queryClient} runtime={fundsRuntime}>
          <WithdrawDialogHost />
        </TestFundsProvider>
      </TestAccountProvider>
    </RuntimeRegistryProvider>
  </QueryClientProvider>
);

const MASTER = "0x1111111111111111111111111111111111111111" as Address;
// 现役托管形态都要用户填目的地：重试类用例填这个地址提交。
const RETRY_DESTINATION = "0x5555555555555555555555555555555555555555";
const HL_TX = "0x3edb0fce9644dbd04054042a8d391201020027b43147faa2e2a3bb215548b5ba";
const ARB_TX = "0xee2a5b1221bee0064b796f2dc30250c9dd9b6bd9642e4f962ce99cc512a41c66";

const mocks = vi.hoisted(() => ({
  spotTokens: [] as readonly SpotTokenMetadata[],
  abstractionMode: undefined as
    "unifiedAccount" | "portfolioMargin" | "disabled" | "default" | "dexAbstraction" | undefined,
  close: vi.fn(),
  custody: "phone" as "local" | "phone" | null,
  /** perps 账户摘要的 perp 口径可提（分离账户超出即先 spot→perp 划转）。 */
  withdrawable: "50",
  /** 按 mode 的可提上限（`maxWithdrawableForMode`）：摘要的 spot USDC 由它反推（见 `createPerpsRuntime`）。 */
  maxWithdrawable: "150",
  // HL exchange 写口（测试 funds runtime 的 exchange 替身）：真 `useWithdraw` 经它们提交。
  withdraw3: vi.fn<(params: unknown) => Promise<unknown>>(),
  usdClassTransfer: vi.fn<(params: unknown) => Promise<unknown>>(),
  /** HL 账本完整读取（结果未知的核实补查）；缺省回空。 */
  ledgerRead: vi.fn<() => Promise<never[]>>(),
  // `/info usdcRouting` 应答（wire 字面量，缺省两向 Legacy）与 Unit `/v2/estimate-fees` 报价表（按 quoteKey，缺省空）。
  usdcRouting: { depositRoute: "bridge", withdrawalRoute: "bridge" } as {
    depositRoute: string | null;
    withdrawalRoute: string | null;
  },
  unitQuotes: {} as Record<
    string,
    { depositFee: string; withdrawalFee: string; depositEta: string; withdrawalEta: string }
  >,
}));

/**
 * perps 账户摘要走真 `useAccountSummary`（fake perps runtime）：按当前 mode 反推 spot USDC，让真
 * `maxWithdrawableForMode` 落在 `mocks.maxWithdrawable`——分离账户 = perp withdrawable + spot total，
 * unified / portfolioMargin = spot total - hold（hold 摆 0）。写后回读（portfolio 的 `useRefreshAccountBalances`
 * → `useRefreshPerpsAccounts(["account"])`）落在摘要 feed 的 `refreshAll` 上，挂探针断言接线。
 */
let refreshPerpsSummary: ReturnType<typeof vi.spyOn> | undefined;
function createPerpsRuntime() {
  const unified =
    mocks.abstractionMode === "unifiedAccount" || mocks.abstractionMode === "portfolioMargin";
  const max = new BigNumber(mocks.maxWithdrawable);
  const runtime = createTestPerpsRuntime({
    accountSummary: new AccountSummary({
      address: MASTER,
      accountValue: mocks.withdrawable,
      totalMarginUsed: "0",
      withdrawable: mocks.withdrawable,
      spotUsdcTotal: (unified ? max : max.minus(mocks.withdrawable)).toFixed(),
      spotUsdcHold: "0",
      positions: [],
    }),
  });
  refreshPerpsSummary = vi.spyOn(runtime.account.summary, "refreshAll");
  return runtime;
}
vi.mock("@/pages/settings/useSwitchNetwork", () => ({
  useSwitchNetwork: () => {
    throw new Error("Withdraw 表单不得消费全局环境切换能力");
  },
}));
vi.mock("@/platform/auth", () => ({
  useHyperliquidAuth: () => ({
    state: { kind: "Ready" },
    masterWallet:
      mocks.custody === null
        ? null
        : { address: "0x1111111111111111111111111111111111111111", custody: mocks.custody },
  }),
  useOpenLoginDialog: () => vi.fn(),
}));
vi.mock("@/platform/shell/fundingDialogStore", () => ({
  useCloseFundingDialog: () => mocks.close,
  useFundingDialogOpen: () => true,
}));

/** 账户模式走真 `useAccountMode`：未给 = HL `userAbstraction` 一直不回。 */
function userAbstraction() {
  return mocks.abstractionMode === undefined
    ? new Promise<never>(() => undefined)
    : Promise.resolve(mocks.abstractionMode as never);
}

/** 制裁闸（`preTransferCheck`）恒放行：宿主测试只验接线，闸本身见 WithdrawForm / contexts/funds 测试。 */
function preTransferCheck() {
  return Promise.resolve({ fee: "0", userExists: true, userHasSentTx: true, isSanctioned: false });
}

let fundsRuntime = createTestFundsRuntime();

beforeEach(() => {
  // spot 元数据 / 账户模式 / 能力读集都走 React Query，换用例清缓存，不让上一例的读串进来。
  queryClient.clear();
  resetFundsStores();
  mocks.abstractionMode = undefined;
  mocks.close.mockReset();
  mocks.custody = "phone";
  mocks.spotTokens = [];
  mocks.withdrawable = "50";
  mocks.maxWithdrawable = "150";
  mocks.withdraw3.mockReset();
  mocks.withdraw3.mockImplementation(() => Promise.resolve({ status: "ok" }));
  mocks.usdClassTransfer.mockReset();
  mocks.usdClassTransfer.mockImplementation(() => Promise.resolve({ status: "ok" }));
  mocks.ledgerRead.mockReset();
  mocks.ledgerRead.mockImplementation(() => Promise.resolve([]));
  mocks.usdcRouting = { depositRoute: "bridge", withdrawalRoute: "bridge" };
  mocks.unitQuotes = {};
  fundsRuntime = createTestFundsRuntime({
    io: {
      // 资金能力读集：usdcRouting / Unit 报价按 mocks 作答；CCTP 提现费（CoreDepositWallet 链上读）未摆 ⇒ 读失败。
      readUsdcRouting: () => Promise.resolve(mocks.usdcRouting),
      readUnitVendorQuotes: () =>
        Promise.resolve({ quotes: new Map(Object.entries(mocks.unitQuotes)) }),
      info: { preTransferCheck },
      exchange: {
        withdraw3: (params: unknown) => mocks.withdraw3(params),
        usdClassTransfer: (params: unknown) => mocks.usdClassTransfer(params),
      },
    },
    ledger: { read: () => mocks.ledgerRead() },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** HL 回包的钱包拒签（EIP-1193 `4001`）：确定没发出。 */
function walletRejection(): Error {
  return Object.assign(new Error("User rejected the request"), { code: 4001 });
}

function amountInput(): HTMLInputElement {
  return screen.getByPlaceholderText("0.00") as HTMLInputElement;
}

/** 等 usdcRouting 读完、表单铺出来（读完前宿主只铺骨架）。 */
async function findForm(): Promise<HTMLInputElement> {
  return (await screen.findByPlaceholderText("0.00")) as HTMLInputElement;
}

/** 填目的地（内嵌钱包必填）与金额，等制裁闸放行后提交。 */
async function submitWithdraw(
  user: ReturnType<typeof userEvent.setup>,
  amount: string,
  destination: string | null = RETRY_DESTINATION,
): Promise<void> {
  await findForm();
  if (destination !== null) {
    const input = screen.getByTestId("withdraw-destination-input") as HTMLInputElement;
    await user.clear(input);
    await user.type(input, destination);
  }
  await user.clear(amountInput());
  await user.type(amountInput(), amount);
  const submit = screen.getByTestId("withdraw-submit") as HTMLButtonElement;
  await waitFor(() => expect(submit.disabled).toBe(false));
  await user.click(submit);
}

describe("WithdrawDialogHost mode-aware maximum", () => {
  it("fee source 失败时 fail closed 并显示错误", async () => {
    mocks.abstractionMode = "unifiedAccount";
    // CCTP route 的 Circle 费率链上读（CoreDepositWallet）失败：io 未摆 `readCctpWithdrawFee` ⇒ 一调即拒。
    mocks.usdcRouting = { depositRoute: "cctp", withdrawalRoute: "cctp" };

    render(renderHostUnderTest());

    expect(
      await screen.findByText("The funding request could not be completed.", undefined, {
        timeout: 10_000,
      }),
    ).toBeTruthy();
  });

  it("账户 mode 未就绪时 fail closed：铺骨架，不默认为分离账户、不铺 max=0 的死表单", async () => {
    // 探针挂在实体原型上：mode 未知时任何账户摘要都不得被按 mode 求上限。
    const maxWithdrawableForMode = vi.spyOn(AccountSummary.prototype, "maxWithdrawableForMode");
    render(renderHostUnderTest());
    // 能力读集（usdcRouting）先落定，排除「只是 route 还没解析」的骨架。
    await waitFor(() =>
      expect(queryClient.getQueryState(["usdc-routing", "mainnet"])?.status).toBe("success"),
    );
    await act(async () => undefined);

    expect(screen.getByTestId("funding-form-skeleton")).toBeTruthy();
    expect(screen.queryByTestId("withdraw-amount-input")).toBeNull();
    expect(maxWithdrawableForMode).not.toHaveBeenCalled();
    expect(mocks.withdraw3).not.toHaveBeenCalled();
  });

  it.each([
    ["成功", () => Promise.resolve({ status: "ok" })],
    ["失败", () => Promise.reject(walletRejection())],
  ] as const)(
    "写后回读接进提现会话：%s都由内核触发，回读 = portfolio 的账户余额回读",
    async (_label, outcome) => {
      const user = userEvent.setup();
      mocks.abstractionMode = "default";
      mocks.withdraw3.mockImplementation(outcome);
      render(renderHostUnderTest());

      await submitWithdraw(user, "10");

      await waitFor(() => expect(refreshPerpsSummary).toHaveBeenCalledTimes(1));
    },
  );
});

describe("WithdrawDialogHost 提现目的地（ADR-0160）", () => {
  const OTHER = "0x3333333333333333333333333333333333333333";
  const LAST = "0x4444444444444444444444444444444444444444";

  // 现役托管形态（local / phone）都不能在 App 外动用资金：目的地一律由用户填写，不固定已连钱包。
  it.each(["local", "phone"] as const)(
    "%s 钱包：给目的地输入框，不把 master 当已连钱包展示",
    async (custody) => {
      mocks.abstractionMode = "unifiedAccount";
      mocks.custody = custody;
      render(renderHostUnderTest());

      await findForm();
      expect(screen.getByTestId("withdraw-destination-input")).toBeTruthy();
      expect(screen.queryByText("Connected wallet")).toBeNull();
    },
  );

  it("内嵌钱包：预填该账户上次用过的地址，改填后提交带用户所填目的地", async () => {
    const user = userEvent.setup();
    mocks.abstractionMode = "unifiedAccount";
    mocks.custody = "local";
    rememberWithdrawDestination(platformRuntime.network.getCurrentNetwork(), MASTER, LAST);
    render(renderHostUnderTest());

    await findForm();
    const input = screen.getByTestId("withdraw-destination-input") as HTMLInputElement;
    expect(input.value).toBe(LAST);
    await submitWithdraw(user, "10", OTHER);

    await waitFor(() =>
      expect(mocks.withdraw3).toHaveBeenCalledWith(
        expect.objectContaining({ amount: "10", destination: OTHER }),
      ),
    );
  });

  it("钱包未就绪：按内嵌 fail closed，给输入框而不是把 master 当已连钱包展示", async () => {
    mocks.abstractionMode = "unifiedAccount";
    mocks.custody = null;
    render(renderHostUnderTest());

    await findForm();
    expect(screen.getByTestId("withdraw-destination-input")).toBeTruthy();
    expect(screen.queryByText("Connected wallet")).toBeNull();
  });

  it("内嵌钱包拒签回到表单：带回上次提交所填的目的地，而不是更早用过的地址", async () => {
    const user = userEvent.setup();
    mocks.abstractionMode = "unifiedAccount";
    mocks.custody = "local";
    mocks.withdraw3.mockImplementation(() => Promise.reject(walletRejection()));
    rememberWithdrawDestination(platformRuntime.network.getCurrentNetwork(), MASTER, LAST);
    render(renderHostUnderTest());

    await submitWithdraw(user, "10", OTHER);

    await screen.findByText("Rejected in your wallet. Nothing was sent.");
    expect((screen.getByTestId("withdraw-destination-input") as HTMLInputElement).value).toBe(
      OTHER,
    );
  });
});

type FlowIntent = Parameters<ReturnType<typeof withdrawalFlowStore.getState>["begin"]>[1];
type FlowEvent = Parameters<ReturnType<typeof withdrawalFlowStore.getState>["dispatch"]>[1];

function flowKey(): string {
  return withdrawalFlowKey(platformRuntime.network.getCurrentNetwork(), MASTER);
}

/** 当前账户的 Flow（store 原样）；`undefined` = 已结束。 */
function storedFlow() {
  return withdrawalFlowStore.getState().flows[flowKey()];
}

/** 已由 HyperCore 接受、正在桥上的 CCTP 提现（实测样本 SIGLA-935 run1）的意图。 */
const CCTP_INTENT: FlowIntent = {
  amount: "1234.5",
  asset: "USDC",
  targetNetwork: "arbitrum",
  routeId: "cctp",
  master: MASTER,
  destination: MASTER,
  maxFeeUsdc: "0.2",
};

/** 经真 store 把 Flow 推到目标阶段（生产由 `useWithdraw` 在 mutation 生命周期里写入）。 */
function seedFlow(intent: Partial<FlowIntent>, ...events: FlowEvent[]): void {
  const key = flowKey();
  const store = withdrawalFlowStore.getState();
  store.begin(key, { ...CCTP_INTENT, ...intent });
  for (const event of events) withdrawalFlowStore.getState().dispatch(key, event);
}

function accepted(amount: string, submittedAgoMs = 0): FlowEvent {
  return { type: "accepted", amount, signedNonce: "1", submittedAt: Date.now() - submittedAgoMs };
}

function ledgerConfirmed(ledgerFee: { amount: string; asset: string } | null = null): FlowEvent {
  return { type: "ledgerConfirmed", ledgerHash: HL_TX, ledgerFee };
}

function arrival(txHash: `0x${string}`, amount: string) {
  return { txHash, amount, time: Date.now(), claimKey: `${txHash}:0` };
}

function unconfirmed(confirmingAgoMs = 0): FlowEvent {
  const now = Date.now();
  return {
    type: "unconfirmed",
    signedNonce: "1",
    submittedAt: now - confirmingAgoMs,
    confirmingSince: now - confirmingAgoMs,
  };
}

/** CCTP 处理中（HL 交易 hash 已从账本记下）。 */
function seedProcessing(submittedAgoMs = 0): void {
  seedFlow({}, accepted("1234.5", submittedAgoMs), ledgerConfirmed());
}

/** CCTP `processing` 超过「较慢」阈值（5 min）与「可结束跟踪」阈值（30 min）的时长。 */
const SLOW_AGO_MS = 300_000 + 1_000;
const END_TRACKING_AGO_MS = 1_800_000 + 1_000;

describe("WithdrawDialogHost 签名中", () => {
  it("签名中留在表单：CTA 显示签名态，不切 Flow 阶段页（与 mobile 同口径，会话 view 排除 signing）", async () => {
    const user = userEvent.setup();
    mocks.abstractionMode = "unifiedAccount";
    mocks.withdraw3.mockImplementation(() => new Promise<never>(() => undefined));
    render(renderHostUnderTest());

    await submitWithdraw(user, "12");

    await waitFor(() =>
      expect(screen.getByTestId("withdraw-submit").textContent).toContain("Confirming withdrawal…"),
    );
    expect(storedFlow()?.stage).toBe("signing");
  });

  it.each([
    {
      step: 1,
      detail: "Move funds from Spot to Perps to withdraw 12 USDC to ",
    },
    { step: 2, detail: null },
  ])("分离账户两签：CTA 上方标第 $step / 2 步", async ({ step, detail }) => {
    const user = userEvent.setup();
    mocks.abstractionMode = "default";
    // perp 可提不够 ⇒ 先 spot→perp 划转（第 1 签）再 withdraw3（第 2 签）；停在哪一签就把那一签挂住。
    mocks.withdrawable = "5";
    if (step === 1) {
      mocks.usdClassTransfer.mockImplementation(() => new Promise<never>(() => undefined));
    } else {
      mocks.withdraw3.mockImplementation(() => new Promise<never>(() => undefined));
    }
    render(renderHostUnderTest());

    await submitWithdraw(user, "12");

    await waitFor(() =>
      expect(screen.getByTestId("withdraw-signing-step").textContent).toContain(
        `Step ${step} of 2`,
      ),
    );
    if (detail === null) expect(screen.queryByTestId("withdraw-signing-detail")).toBeNull();
    else expect(screen.getByTestId("withdraw-signing-detail").textContent).toContain(detail);
  });

  it("签名中关弹窗：不丢仍在等钱包的 mutation、不结束 Flow", async () => {
    const user = userEvent.setup();
    mocks.abstractionMode = "unifiedAccount";
    mocks.withdraw3.mockImplementation(() => new Promise<never>(() => undefined));
    render(renderHostUnderTest());
    await submitWithdraw(user, "12");
    await waitFor(() => expect(storedFlow()?.stage).toBe("signing"));

    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(mocks.close).toHaveBeenCalledOnce();
    // mutation 未被 reset（仍是签名态）、Flow 仍在
    expect(screen.getByTestId("withdraw-submit").textContent).toContain("Confirming withdrawal…");
    expect(storedFlow()?.stage).toBe("signing");
  });

  it("签名中按 Esc：与 Close 一样，签名不中断", async () => {
    const user = userEvent.setup();
    mocks.abstractionMode = "unifiedAccount";
    mocks.withdraw3.mockImplementation(() => new Promise<never>(() => undefined));
    render(renderHostUnderTest());
    await submitWithdraw(user, "12");
    await waitFor(() => expect(storedFlow()?.stage).toBe("signing"));

    await user.keyboard("{Escape}");

    expect(mocks.close).toHaveBeenCalledOnce();
    expect(screen.getByTestId("withdraw-submit").textContent).toContain("Confirming withdrawal…");
    expect(storedFlow()?.stage).toBe("signing");
  });

  it("钱包拒签后回到表单：显示 Nothing was sent，金额保留，可直接重试", async () => {
    const user = userEvent.setup();
    mocks.abstractionMode = "unifiedAccount";
    mocks.withdraw3.mockImplementationOnce(() => Promise.reject(walletRejection()));
    render(renderHostUnderTest());
    await submitWithdraw(user, "12");

    await screen.findByText("Rejected in your wallet. Nothing was sent.");
    expect(amountInput().value).toBe("12");

    const submit = screen.getByTestId("withdraw-submit") as HTMLButtonElement;
    await waitFor(() => expect(submit.disabled).toBe(false));
    await user.click(submit);
    await waitFor(() => expect(mocks.withdraw3).toHaveBeenCalledTimes(2));
    expect(mocks.withdraw3).toHaveBeenLastCalledWith(
      expect.objectContaining({ amount: "12", destination: RETRY_DESTINATION }),
    );
  });

  it("两步提现第二签被拒：不说 Nothing was sent，写明提现没发出、余额已划到 Perps", async () => {
    const user = userEvent.setup();
    mocks.abstractionMode = "default";
    mocks.maxWithdrawable = "2000";
    // perp 可提 50、提 1120 ⇒ 先划 1070 到 Perps（第一签成功），第二签 withdraw3 被拒。
    mocks.withdraw3.mockImplementation(() => Promise.reject(walletRejection()));
    render(renderHostUnderTest());
    await submitWithdraw(user, "1120");

    expect(
      await screen.findByText(
        "Rejected in your wallet. No withdrawal was sent; 1,070 USDC was moved from Spot to Perps.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Rejected in your wallet. Nothing was sent.")).toBeNull();
  });
});

describe("WithdrawDialogHost Withdrawal Flow 阶段页", () => {
  it("处理中：金额卡 + Hyperliquid → Arbitrum + 三步时间线，第一步挂 HL 交易链接；不渲染表单", () => {
    seedProcessing();
    render(renderHostUnderTest());

    expect(screen.getByTestId("withdraw-flow-processing")).toBeTruthy();
    expect(screen.getByText("1,234.5 USDC")).toBeTruthy();
    expect(screen.getByText("Hyperliquid → Arbitrum")).toBeTruthy();
    expect(screen.getByText("Sent from Hyperliquid")).toBeTruthy();
    const hlLink = screen.getByTestId("withdraw-flow-hl-tx-link") as HTMLAnchorElement;
    expect(hlLink.href).toBe(`https://app.hyperliquid.xyz/explorer/tx/${HL_TX}`);
    expect(hlLink.textContent).toContain("0x3edb…b5ba");
    expect(screen.getByText("Moving to Arbitrum")).toBeTruthy();
    expect(screen.getByText("Usually within a minute")).toBeTruthy();
    expect(screen.getByTestId("withdraw-flow-step-available").dataset["state"]).toBe("todo");
    expect(screen.queryByTestId("withdraw-amount-input")).toBeNull();
  });

  it("处理中（Legacy）：没有 HL 交易链接，预计到账约 5 分钟", () => {
    seedFlow({ routeId: "legacy-bridge", maxFeeUsdc: "1" }, accepted("1234.5"));
    render(renderHostUnderTest());

    expect(screen.queryByTestId("withdraw-flow-hl-tx-link")).toBeNull();
    expect(screen.getByText("Usually about 5 minutes")).toBeTruthy();
  });

  it("处理中点 Close：关弹窗但不结束 Flow（到账检测继续）", () => {
    seedProcessing();
    render(renderHostUnderTest());

    fireEvent.click(screen.getByTestId("withdraw-flow-close"));
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(storedFlow()?.stage).toBe("processing");
  });

  it("较慢：时间线第二步转警示 + 资金安全说明 + 区块浏览器链接，仍在等待", () => {
    seedProcessing(SLOW_AGO_MS);
    render(renderHostUnderTest());

    expect(screen.getByTestId("withdraw-flow-slow")).toBeTruthy();
    expect(screen.getByText("Taking longer than usual")).toBeTruthy();
    expect(
      screen.getByText("The bridge is busy. Your funds are safe and will arrive."),
    ).toBeTruthy();
    const explorer = screen.getByTestId("withdraw-flow-explorer-link") as HTMLAnchorElement;
    expect(explorer.href).toBe(`https://arbiscan.io/address/${MASTER}#tokentxns`);
    expect(screen.getByTestId("withdraw-flow-step-bridging").dataset["state"]).toBe("active");
  });

  it("较慢未过结束阈值：不给 Stop tracking（只能 Close，Flow 继续等）", () => {
    seedProcessing(SLOW_AGO_MS);
    render(renderHostUnderTest());

    expect(screen.queryByTestId("withdraw-flow-end-tracking")).toBeNull();
    expect(screen.queryByTestId("withdraw-flow-end-tracking-hint")).toBeNull();
  });

  it("较慢超过结束阈值：给 HL 历史核对提示 + Stop tracking；点击结束 Flow、弹窗不关，回到空表单可再提现", async () => {
    mocks.abstractionMode = "unifiedAccount";
    seedProcessing(END_TRACKING_AGO_MS);
    render(renderHostUnderTest());

    expect(screen.getByTestId("withdraw-flow-slow")).toBeTruthy();
    const history = screen.getByTestId(
      "withdraw-flow-end-tracking-hl-history-link",
    ) as HTMLAnchorElement;
    expect(history.href).toBe(`https://app.hyperliquid.xyz/explorer/address/${MASTER}`);
    fireEvent.click(screen.getByTestId("withdraw-flow-end-tracking"));
    expect(storedFlow()).toBeUndefined();
    expect(mocks.close).not.toHaveBeenCalled();

    expect((await findForm()).value).toBe("");
  });

  it("已到账：对勾 + 回执（金额 / 手续费 / 实到 / 目的地址 / 路线 / HL 交易 / Arbitrum 交易）", () => {
    seedFlow({ amount: "7" }, accepted("7"), ledgerConfirmed(), {
      type: "arrived",
      arrival: arrival(ARB_TX, "6.8"),
    });
    render(renderHostUnderTest());

    expect(screen.getByTestId("withdraw-flow-arrived")).toBeTruthy();
    expect(screen.getByText("Withdrawal complete")).toBeTruthy();
    expect(screen.getByTestId("withdraw-flow-receipt-amount").textContent).toBe("7 USDC");
    expect(screen.getByTestId("withdraw-flow-receipt-fee").textContent).toBe("0.2 USDC");
    expect(screen.getByTestId("withdraw-flow-receipt-received").textContent).toBe("6.8 USDC");
    expect(screen.getByTestId("withdraw-flow-receipt-destination").textContent).toBe("0x1111…1111");
    expect(screen.getByRole("button", { name: "Copy address" })).toBeTruthy();
    expect(screen.getByText("Hyperliquid → Arbitrum")).toBeTruthy();
    expect((screen.getByTestId("withdraw-flow-receipt-hl-tx-link") as HTMLAnchorElement).href).toBe(
      `https://app.hyperliquid.xyz/explorer/tx/${HL_TX}`,
    );
    expect(
      (screen.getByTestId("withdraw-flow-receipt-target-tx-link") as HTMLAnchorElement).href,
    ).toBe(`https://arbiscan.io/tx/${ARB_TX}`);
  });

  /** 已到账（实到 1234.3，费 0.2）。 */
  function seedArrived(): void {
    seedFlow({}, accepted("1234.5"), ledgerConfirmed(), {
      type: "arrived",
      arrival: arrival(ARB_TX, "1234.3"),
    });
  }

  it("已到账点 Done：结束 Flow 并关弹窗", () => {
    seedArrived();
    render(renderHostUnderTest());

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(storedFlow()).toBeUndefined();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("已到账点 Withdraw more：结束 Flow、弹窗不关，回到空表单", async () => {
    mocks.abstractionMode = "unifiedAccount";
    seedArrived();
    render(renderHostUnderTest());

    fireEvent.click(screen.getByRole("button", { name: "Withdraw more" }));
    expect(storedFlow()).toBeUndefined();
    expect(mocks.close).not.toHaveBeenCalled();

    expect((await findForm()).value).toBe("");
  });

  it("有进行中流程时（重）开弹窗显示进度，不给第二张表单", () => {
    seedProcessing();
    const view = render(renderHostUnderTest());
    fireEvent.click(screen.getByTestId("withdraw-flow-close"));

    view.unmount();
    render(renderHostUnderTest());
    expect(screen.getByTestId("withdraw-flow-processing")).toBeTruthy();
    expect(screen.queryByTestId("withdraw-amount-input")).toBeNull();
  });
});

describe("WithdrawDialogHost 结果未知 ⇒ 确认中，由 HL 账本核实", () => {
  /** 传输层断了（无法归类的写失败 fail closed 到 ambiguous）。 */
  const unknownFailure = () => Promise.reject(new Error("fetch failed"));
  /** 结果未知的核实窗口（CCTP 60 s）+ 宽限（30 s）已过。 */
  const UNVERIFIED_AGO_MS = 60_000 + 30_000 + 1_000;

  it("确认中：Confirming your withdrawal… + 金额，不渲染表单、不给重试，也不把用户丢去翻历史", async () => {
    const user = userEvent.setup();
    mocks.abstractionMode = "unifiedAccount";
    mocks.maxWithdrawable = "2000";
    mocks.withdraw3.mockImplementation(unknownFailure);
    render(renderHostUnderTest());
    await submitWithdraw(user, "1234.5");

    expect(await screen.findByTestId("withdraw-flow-confirming")).toBeTruthy();
    expect(screen.getByText("Confirming your withdrawal…")).toBeTruthy();
    expect(screen.getByTestId("withdraw-flow-confirming-amount").textContent).toBe("1,234.5 USDC");
    // 本例按壳当前 usdcRouting（Legacy）提交：核实最长约 15 分钟
    expect(screen.getByTestId("withdraw-flow-confirming-eta").textContent).toContain(
      "up to 15 minutes",
    );
    expect(screen.queryByTestId("withdraw-submit")).toBeNull();
    expect(screen.queryByTestId("withdraw-flow-hl-history-link")).toBeNull();
    expect(screen.queryByText("The funding request could not be completed.")).toBeNull();
  });

  it("确认中（CCTP）：通常一分钟内有结论", () => {
    seedFlow({}, unconfirmed());
    render(renderHostUnderTest());

    expect(screen.getByTestId("withdraw-flow-confirming-eta").textContent).toContain(
      "under a minute",
    );
  });

  it("确认中（Legacy）：写明可能要 15 分钟，免得被当成失败", () => {
    seedFlow({ routeId: "legacy-bridge", maxFeeUsdc: "1" }, unconfirmed());
    render(renderHostUnderTest());

    expect(screen.getByTestId("withdraw-flow-confirming-eta").textContent).toContain(
      "up to 15 minutes",
    );
  });

  it("确认中点 Close：关弹窗，不结束 Flow（核实继续）", () => {
    seedFlow({}, unconfirmed());
    render(renderHostUnderTest());

    fireEvent.click(screen.getByTestId("withdraw-flow-confirming-close"));
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(storedFlow()?.stage).toBe("confirming");
  });

  it("结局一·核实命中：进入处理中（与正常提交一致）", async () => {
    const user = userEvent.setup();
    mocks.abstractionMode = "unifiedAccount";
    mocks.withdraw3.mockImplementation(unknownFailure);
    render(renderHostUnderTest());
    await submitWithdraw(user, "12");
    await screen.findByTestId("withdraw-flow-confirming");

    // HL 账本核实到本次出账（生产由账本补查 / WS 推送得出）
    act(() =>
      withdrawalFlowStore
        .getState()
        .dispatch(flowKey(), { type: "submissionConfirmed", ledgerHash: HL_TX, ledgerFee: null }),
    );

    expect(screen.getByTestId("withdraw-flow-processing")).toBeTruthy();
    expect(screen.getByTestId("withdraw-flow-hl-tx-link")).toBeTruthy();
  });

  /** 提交结果未知 ⇒ 核实结论「确认没发出」（生产由窗口结束后的账本补查得出）。 */
  async function settleNotSent(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    mocks.withdraw3.mockImplementationOnce(unknownFailure);
    await submitWithdraw(user, "12");
    await screen.findByTestId("withdraw-flow-confirming");
    act(() => withdrawalFlowStore.getState().dispatch(flowKey(), { type: "confirmedNotSent" }));
  }

  it("结局二·确认没发出：回到表单说 Nothing was sent，金额保留，可直接重试；不再显示结果未知的错误", async () => {
    const user = userEvent.setup();
    mocks.abstractionMode = "unifiedAccount";
    render(renderHostUnderTest());
    await settleNotSent(user);

    expect((await screen.findByTestId("withdraw-not-sent")).textContent).toContain(
      "Nothing was sent",
    );
    expect(screen.queryByText("The funding request could not be completed.")).toBeNull();
    expect(amountInput().value).toBe("12");

    const submit = screen.getByTestId("withdraw-submit") as HTMLButtonElement;
    await waitFor(() => expect(submit.disabled).toBe(false));
    await user.click(submit);
    await waitFor(() => expect(mocks.withdraw3).toHaveBeenCalledTimes(2));
    expect(mocks.withdraw3).toHaveBeenLastCalledWith(
      expect.objectContaining({ amount: "12", destination: RETRY_DESTINATION }),
    );
  });

  it("确认没发出的提示在关弹窗后清除", async () => {
    const user = userEvent.setup();
    mocks.abstractionMode = "unifiedAccount";
    render(renderHostUnderTest());
    await settleNotSent(user);
    await screen.findByTestId("withdraw-not-sent");

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("withdraw-not-sent")).toBeNull());
  });

  it("结局三·窗口到期仍无定论：不再转圈，给明确指引 + HL 历史链接；Close 只关弹窗，不给放弃核实回到表单的出口", () => {
    // 账本一直读不到（补查挂起）：拿不到定论
    mocks.ledgerRead.mockImplementation(() => new Promise<never>(() => undefined));
    seedFlow({}, unconfirmed(UNVERIFIED_AGO_MS));
    render(renderHostUnderTest());

    expect(screen.getByTestId("withdraw-flow-unverified")).toBeTruthy();
    expect(screen.getByText("We couldn't confirm your withdrawal")).toBeTruthy();
    expect(screen.queryByTestId("withdraw-flow-confirming")).toBeNull();
    const history = screen.getByTestId("withdraw-flow-hl-history-link") as HTMLAnchorElement;
    expect(history.href).toBe(`https://app.hyperliquid.xyz/explorer/address/${MASTER}`);

    fireEvent.click(screen.getByTestId("withdraw-flow-unverified-close"));
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(storedFlow()?.stage).toBe("confirming");

    expect(screen.queryByTestId("withdraw-submit")).toBeNull();
    expect(screen.queryByText("Stop checking")).toBeNull();
  });
});

/** HyperEVM 路线的 Flow（ADR-0159；testnet 实测样本，spike FINDINGS）。 */
const SYSTEM_TX = "0xbaaecd427d4ccfde5b7f3ad9a29689709a24f36225dc4fa9b44d4d704574e7b0";
const HYPEREVM_INTENT: Partial<FlowIntent> = {
  routeId: "hyperevm",
  targetNetwork: "hyperevm",
  amount: "1",
  maxFeeUsdc: "0",
};

describe("WithdrawDialogHost HyperEVM 路线（ADR-0159）", () => {
  it("处理中：Hyperliquid → HyperEVM，常规时长秒级，第一步挂 HL 交易链接", () => {
    seedFlow(HYPEREVM_INTENT, accepted("1"), ledgerConfirmed());
    render(renderHostUnderTest());

    expect(screen.getByTestId("withdraw-flow-processing")).toBeTruthy();
    expect(screen.getByText("Hyperliquid → HyperEVM")).toBeTruthy();
    expect(screen.getByText("Moving to HyperEVM")).toBeTruthy();
    expect(screen.getByText("Usually a few seconds")).toBeTruthy();
    expect(screen.getByTestId("withdraw-flow-hl-tx-link")).toBeTruthy();
  });

  it("较慢且目标链没有浏览器（testnet）：不给区块浏览器链接", () => {
    vi.spyOn(platformRuntime.network, "getCurrentNetwork").mockReturnValue("testnet");
    // HyperEVM「较慢」阈值 1 分钟
    seedFlow(HYPEREVM_INTENT, accepted("1", 61_000), ledgerConfirmed());
    render(renderHostUnderTest());

    expect(screen.getByTestId("withdraw-flow-slow")).toBeTruthy();
    expect(screen.getByText("Your funds are safe and will arrive.")).toBeTruthy();
    expect(screen.queryByTestId("withdraw-flow-explorer-link")).toBeNull();
  });

  it("已到账回执：Fee 为账本上的 HYPE，You received = 提交额，Route 到 HyperEVM；浏览器打不开 system tx 就不列目标链交易", () => {
    seedFlow(
      HYPEREVM_INTENT,
      accepted("1"),
      ledgerConfirmed({ amount: "0.00002", asset: "HYPE" }),
      {
        type: "arrived",
        arrival: arrival(SYSTEM_TX, "1"),
      },
    );
    render(renderHostUnderTest());

    expect(screen.getByText("1 USDC arrived in your wallet on HyperEVM.")).toBeTruthy();
    expect(screen.getByTestId("withdraw-flow-receipt-amount").textContent).toBe("1 USDC");
    expect(screen.getByTestId("withdraw-flow-receipt-fee").textContent).toBe("0.00002 HYPE");
    expect(screen.getByTestId("withdraw-flow-receipt-received").textContent).toBe("1 USDC");
    expect(screen.getByText("Hyperliquid → HyperEVM")).toBeTruthy();
    expect(screen.getByTestId("withdraw-flow-receipt-hl-tx-link")).toBeTruthy();
    expect(screen.queryByTestId("withdraw-flow-receipt-target-tx-link")).toBeNull();
    expect(screen.queryByText("HyperEVM transaction")).toBeNull();
  });

  it("到账复查翻转：不宣称已到账，提示核对 HyperEVM 余额 + HL 交易链接；Done 结束 Flow 并关弹窗", () => {
    seedFlow(HYPEREVM_INTENT, accepted("1"), ledgerConfirmed(), {
      type: "arrivalHeld",
      arrival: arrival(SYSTEM_TX, "1"),
    });
    render(renderHostUnderTest());

    expect(screen.getByTestId("withdraw-flow-unverified-arrival")).toBeTruthy();
    expect(screen.queryByTestId("withdraw-flow-arrived")).toBeNull();
    expect(screen.getByText("We couldn't confirm your withdrawal arrived")).toBeTruthy();
    const link = screen.getByTestId(
      "withdraw-flow-unverified-arrival-hl-link",
    ) as HTMLAnchorElement;
    expect(link.href).toBe(`https://app.hyperliquid.xyz/explorer/tx/${HL_TX}`);

    fireEvent.click(screen.getByTestId("withdraw-flow-unverified-arrival-done"));
    expect(storedFlow()).toBeUndefined();
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});

describe("WithdrawDialogHost capability fail closed", () => {
  it("默认发布集合只有 USDC——弹窗 Asset 下拉不凭空多出资产", async () => {
    mocks.abstractionMode = "default";
    render(renderHostUnderTest());

    await findForm();
    const asset = screen.getByRole("combobox", { name: "Asset" }) as HTMLButtonElement;
    expect(asset.textContent).toContain("USDC");
  });

  it("选中 unit-withdraw capability 时渲染 UnitWithdrawForm，不是通用 USDC 表单（SIGLA-876）", async () => {
    const user = userEvent.setup();
    mocks.abstractionMode = "default";
    // Unit 提现只在 testnet 放行签名活路径、mainnet 首发资产不含 BTC：本例把两道网络闸打开。
    vi.spyOn(platformRuntime.network, "isUnitWithdrawEnabled").mockReturnValue(true);
    vi.spyOn(platformRuntime.network, "getFundingLaunchAssets").mockReturnValue(null);
    mocks.unitQuotes = {
      bitcoin: {
        depositFee: "0.0001",
        withdrawalFee: "0.00001",
        depositEta: "20m",
        withdrawalEta: "14m",
      },
    };
    // jsdom 缺 Radix Select 依赖的 pointer capture / scrollIntoView
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
    render(renderHostUnderTest());

    await findForm();
    await user.click(screen.getByRole("combobox", { name: "Asset" }));
    await user.click(await screen.findByRole("option", { name: /BTC/ }));

    expect(await screen.findByTestId("unit-withdraw-form")).toBeTruthy();
    expect(screen.queryByTestId("withdraw-amount-input")).toBeNull();
    expect(screen.queryByTestId("withdraw-hyperevm")).toBeNull();
  });
});

const USDC_SPOT_TOKEN: SpotTokenMetadata = {
  name: "USDC",
  displayName: "USDC",
  szDecimals: 8,
  index: 0,
  tokenId: "0xusdc",
  weiDecimals: 8,
  evmContract: { address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", extraWeiDecimals: -2 },
  isHyperEvmNative: false,
};

describe("WithdrawDialogHost HyperEVM 路线按托管形态发布（ADR-0160）", () => {
  it.each(["local", "phone", null] as const)(
    "🔴 %s 钱包不发布 HyperEVM route——提到自己的 HyperEVM 地址无 gas、App 无转回即搁浅",
    async (custody) => {
      mocks.abstractionMode = "unifiedAccount";
      mocks.custody = custody;
      mocks.spotTokens = [USDC_SPOT_TOKEN];
      render(renderHostUnderTest());

      await findForm();
      expect(screen.queryByRole("combobox", { name: "Withdraw to network" })).toBeNull();
      expect(screen.queryByText("HyperEVM")).toBeNull();
    },
  );
});
