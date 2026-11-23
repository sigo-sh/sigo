// @vitest-environment jsdom
/**
 * AccountPopover 状态分支单元测试（SessionState 词汇，ADR-0055）。
 *
 * 不真实跑 AuthSession / Privy / Router；mock `@/platform/auth` 暴露 state + 命令 spy，逐个断言：
 * - state.kind 渲染对应 CTA 文案
 * - 主按钮 click 调用对应命令
 *
 * 注意：PopoverFrame 现基于 uikit Popover（Radix），content 经 portal 挂 document.body，
 * 需点击 trigger 打开才渲染 children；对 content 的断言走 `document.body`（非 render 的
 * container），apps/web 不引入 @testing-library/jest-dom，故断言走原生 DOM API。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  type AccountContextValue,
  type SessionState,
} from "@sigla/account";
import { asAddress, shortenAddress as formatAddress } from "@sigla/shared-kernel";

import { EnableTradingExplainer } from "../EnableTradingExplainer";
import { LoginDialogHost } from "./CTAConnect";
import { AccountPopover } from "./index";

// 全壳唯一 EnableTradingExplainer 宿主使用 uikit Dialog（useIsMobile → window.matchMedia，jsdom 无）。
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

// Radix（Popover / Dialog）在 jsdom 缺失的 pointer-capture / scrollIntoView 垫片，
// 否则点击 trigger 打开浮层时抛错。
Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();
Element.prototype.scrollIntoView = vi.fn();

// ---- module mocks --------------------------------------------------------

vi.mock("@sigla/uikit/ui/sonner", () => ({
  useToast: () => ({ toast: { show: vi.fn() } }),
}));

const logout = vi.fn();
const refresh = vi.fn();
const enableTradingRun = vi.fn(async () => true);

// CTAEnableTrading 消费的合并签名 hook（NeedsApproval 各档共用）；
// popover 单测只关心点击是否触发 run()，hook 自身逻辑在 useEnableTrading.test 覆盖。
let enableTradingStub = {
  step: "idle" as "idle" | "agent" | "builderFee",
  phase: null as null | "switchingChain" | "awaitingSignature" | "submitting",
  steps: [] as ReadonlyArray<"agent" | "builderFee">,
  isPending: false,
  error: null as Error | null,
  needsDeposit: false,
  signsSilently: false,
  run: enableTradingRun,
};

let currentState: SessionState = { kind: "SignedOut" };

vi.mock("@/platform/auth", () => ({
  useOpenLoginDialog: () => vi.fn(),
  useHyperliquidAuth: () => ({
    state: currentState,
    masterWallet:
      currentState.kind === "SignedOut"
        ? null
        : ({
            address: MASTER,
            custody: enableTradingStub.signsSilently ? "local" : "phone",
            label: "Sigla App",
          } as AccountContextValue["masterWallet"]),
    agentWallet: null,
    refreshError: null,
    enable: { pending: false, step: null, phase: null, error: null },
    builderFee: { pending: false, error: null },
    logout,
    refresh,
    enableTrading: enableTradingRun,
    approveBuilderFee: vi.fn(),
    revokeBuilderFee: vi.fn(),
    nextMasterNonce: vi.fn(() => 1),
  }),
}));

// 扫码弹窗本体替身化（行为由 PairingLoginDialog 自己的测试守）。
vi.mock("../pairing-login/PairingLoginDialog", () => ({
  PairingLoginDialog: () => <div data-testid="pairing-login-dialog" />,
}));

vi.mock("../../enableTradingButtonLabel", () => ({
  // 与真实实现一致（pure label helper），保证「请在钱包中确认」文案断言成立。
  enableTradingButtonLabel: (
    step: "idle" | "agent" | "builderFee",
    phase: null | "switchingChain" | "awaitingSignature" | "submitting",
    signsSilently: boolean,
    _steps: ReadonlyArray<"agent" | "builderFee">,
  ): string => {
    if (step === "idle") return "开启交易";
    const part = step === "agent" ? "1/2 授权 Agent" : "2/2 授权 Builder Fee";
    if (phase === "submitting") return `提交中（${part}）`;
    if (signsSilently) return `开启交易中（${part}）`;
    return `请在钱包中确认（${part}）`;
  },
}));

// ---- harness -------------------------------------------------------------

const MASTER = asAddress("0x" + "1".repeat(40));
const AGENT = asAddress("0x" + "2".repeat(40));
const onOpenDeposit = vi.fn();
const onOpenWithdraw = vi.fn();

// app 壳注入的 settings 链接 stub：真实 app 内部用路由器 Link（客户端跳转），
// 单测不挂 router，用等价 <a> 还原「指向账户管理页」语义供下方断言。
function StubSettingsLink({
  children,
  ...props
}: {
  children: ReactNode;
  className?: string;
  "data-testid"?: string;
}) {
  return (
    <a href="/zh-CN/settings" {...props}>
      {children}
    </a>
  );
}

// apps/web vitest 用 @lingui babel-macro 把 useLingui 宏转运行时调用，故用 I18nProvider 包裹
// 而非 mock 宏（激活空 en-US catalog，t 回退源文本，断言不变）。
beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

function renderPopover() {
  const accountValue = {
    state: currentState,
    masterWallet: null,
    agentWallet: null,
    refreshError: null,
    enable: {
      pending: enableTradingStub.isPending,
      step: enableTradingStub.step === "idle" ? null : enableTradingStub.step,
      phase: enableTradingStub.phase,
      error: enableTradingStub.needsDeposit
        ? new Error("Must deposit before performing actions")
        : enableTradingStub.error,
    },
    builderFee: { pending: false, error: null },
    enableTrading: enableTradingRun,
    connect: vi.fn(),
  } as unknown as AccountContextValue;
  return render(
    <I18nProvider i18n={i18n}>
      <AccountSessionProvider value={accountValue}>
        <TradingWriteIntentProvider
          onOpenDeposit={onOpenDeposit}
          renderExplainer={(props) => <EnableTradingExplainer {...props} />}
        >
          <AccountPopover
            onOpenDeposit={onOpenDeposit}
            onOpenWithdraw={onOpenWithdraw}
            SettingsLink={StubSettingsLink}
          />
          <LoginDialogHost />
        </TradingWriteIntentProvider>
      </AccountSessionProvider>
    </I18nProvider>,
  );
}

/**
 * Radix Popover 靠点击 trigger 打开；content 随即 portal 到 document.body。
 * 之后对 content 的断言一律走 `document.body`（非 render 的 container）。
 */
function openPopover() {
  fireEvent.click(screen.getByTestId("account-popover-trigger"));
}

/**
 * 点说明窗「确认」——必须 await。
 *
 * useEnableTradingExplainer.onConfirm 是 `run().then(close).finally(setIsConfirming(false))`：
 * 两次 setState 落在 promise 结算之后。同步点完就断言的话，这两次更新会在用例体结束后才到，
 * 即 React 的 "An update to CTAEnableTrading inside a test was not wrapped in act(...)"。
 * 用 `await act(async …)` 把结算与随之而来的重渲染都收进 act 作用域。
 */
async function confirmExplainer() {
  await act(async () => {
    fireEvent.click(screen.getByTestId("enable-trading-explainer-confirm"));
  });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  currentState = { kind: "SignedOut" };
  enableTradingStub = {
    step: "idle",
    phase: null,
    steps: [],
    isPending: false,
    error: null,
    needsDeposit: false,
    signsSilently: false,
    run: enableTradingRun,
  };
});

// ---- tests ---------------------------------------------------------------

describe("AccountPopover — SessionState CTA map", () => {
  it("SignedOut → 渲染「Log in」+ 点击打开扫码登录弹窗", () => {
    currentState = { kind: "SignedOut" };
    const { getByTestId } = renderPopover();

    const btn = getByTestId("account-popover-connect");
    expect(btn.textContent).toContain("Log in");

    fireEvent.click(btn);
    expect(document.body.querySelector("[data-testid='pairing-login-dialog']")).toBeTruthy();
  });

  it("Initializing（设备会话加载、身份未知）→ 中性 spinner，不显「Log in」", () => {
    currentState = { kind: "Initializing" };
    const { getByTestId, queryByTestId } = renderPopover();
    expect(getByTestId("account-popover-loading")).toBeTruthy();
    expect(queryByTestId("account-popover-connect")).toBeNull();
  });

  it("Preparing（已认证、master 待就绪）→ spinner + 登出逃生口，不闪「连接钱包」", () => {
    currentState = { kind: "Preparing" };
    const { queryByTestId } = renderPopover();
    // 登录后不再退化成连接按钮（本次修复的核心断言）。
    expect(queryByTestId("account-popover-connect")).toBeNull();
    openPopover();
    expect(document.body.textContent).toContain("Preparing your account");
    // 逃生口：真断开这一罕见路径可从此登出回到 SignedOut 重连。
    expect(queryByTestId("account-popover-disconnect")).toBeTruthy();
  });

  it("WrongRole → 错误提示 + 角色名 + 「切换 master」文案 + 不渲染 approve CTA", () => {
    currentState = { kind: "WrongRole", address: MASTER, role: "agent" };
    const { queryByTestId } = renderPopover();
    openPopover();

    expect(document.body.textContent).toContain("Wallet Role Error");
    expect(document.body.textContent).toContain("agent wallet");
    expect(document.body.textContent).toContain("Switch to your master wallet");
    expect(queryByTestId("account-popover-approve-agent")).toBeNull();
    // ADR-0042：报错态也必须能看到并复制完整地址（修「WrongRole 看不到地址」盲区）。
    expect(document.body.querySelector("[data-testid='account-popover-address']")).toBeTruthy();
    expect(
      document.body.querySelector("[data-testid='account-popover-address-copy']"),
    ).toBeTruthy();
  });

  // SIGLA-1391：多签用户「切回 master」不可执行 → 专属文案，且不出现该句 / approve CTA。
  it("WrongRole(multiSig) → 多签专属拦截文案，不沿用「切换 master」", () => {
    currentState = { kind: "WrongRole", address: MASTER, role: "multiSig" };
    const { queryByTestId } = renderPopover();
    openPopover();

    expect(queryByTestId("account-popover-multisig")).toBeTruthy();
    expect(document.body.textContent).toContain("Multi-Sig Account");
    expect(document.body.textContent).toContain("does not support multi-sig trading");
    expect(document.body.textContent).not.toContain("Switch to your master wallet");
    expect(queryByTestId("account-popover-approve-agent")).toBeNull();
    expect(queryByTestId("account-popover-disconnect")).toBeTruthy();
  });

  it("Resolving（就绪解析在飞，含已登录刷新页首刷）→ 过渡 spinner + 重试按钮", () => {
    currentState = { kind: "Resolving", masterAddress: MASTER };
    const { getByTestId } = renderPopover();
    openPopover();

    expect(document.body.textContent).toContain("Checking account status");
    const retry = getByTestId("account-popover-retry");
    expect(retry).toBeTruthy();
    fireEvent.click(retry);
    expect(refresh).toHaveBeenCalled();
  });

  it("NeedsApproval（全缺）→ 渲染合并「开启交易」CTA + 点击 → 弹说明窗 → 确认才 run()", async () => {
    currentState = {
      kind: "NeedsApproval",
      masterAddress: MASTER,
      missing: ["agent", "builderFee"],
      agentAddress: null,
    };
    const { getByTestId } = renderPopover();
    openPopover();

    const btn = getByTestId("account-popover-enable-trading");
    expect(btn.textContent).toContain("开启交易");

    // 点 CTA 先弹说明窗，不直接连签（Q2=a：说明窗 gate 住 run）。
    fireEvent.click(btn);
    expect(enableTradingRun).not.toHaveBeenCalled();

    // 窗内确认才触发连签（Dialog 经 portal 挂 document.body，用 screen 查）。
    await confirmExplainer();
    expect(enableTradingRun).toHaveBeenCalled();
  });

  it("NeedsApproval（只缺 fee）→ 同一「开启交易」CTA + 点击 → 弹说明窗 → 确认才 run()", async () => {
    currentState = {
      kind: "NeedsApproval",
      masterAddress: MASTER,
      missing: ["builderFee"],
      agentAddress: AGENT,
    };
    const { getByTestId } = renderPopover();
    openPopover();

    const btn = getByTestId("account-popover-enable-trading");
    expect(btn.textContent).toContain("开启交易");

    fireEvent.click(btn);
    expect(enableTradingRun).not.toHaveBeenCalled();

    await confirmExplainer();
    expect(enableTradingRun).toHaveBeenCalled();
  });

  it("NeedsApproval + needsDeposit → 额外渲染充值按钮 + 调用 app 注入的充值回调", () => {
    currentState = {
      kind: "NeedsApproval",
      masterAddress: MASTER,
      missing: ["agent", "builderFee"],
      agentAddress: null,
    };
    enableTradingStub = { ...enableTradingStub, needsDeposit: true };
    const { getByTestId } = renderPopover();
    openPopover();

    const depositBtn = getByTestId("account-popover-deposit");
    fireEvent.click(depositBtn);
    expect(onOpenDeposit).toHaveBeenCalled();
  });

  it("NeedsApproval + 外部钱包签名中 → 按钮文案提示在钱包确认", () => {
    currentState = {
      kind: "NeedsApproval",
      masterAddress: MASTER,
      missing: ["agent", "builderFee"],
      agentAddress: null,
    };
    enableTradingStub = {
      ...enableTradingStub,
      step: "agent",
      phase: "awaitingSignature",
      signsSilently: false,
    };
    const { getByTestId } = renderPopover();
    openPopover();

    expect(getByTestId("account-popover-enable-trading").textContent).toContain("请在钱包中确认");
  });

  it("Ready → 快捷菜单：master 地址 + Deposit/Withdraw + 设置入口（无 builder fee 明细/transfer/revoke）", () => {
    currentState = {
      kind: "Ready",
      masterAddress: MASTER,
      agentAddress: AGENT,
      builderFeeApprovedTenthsOfBp: 50,
    };
    const { getByTestId, queryByTestId } = renderPopover();
    openPopover();

    // 账户身份地址行（下沉 PopoverFrame，所有连上态共享，ADR-0042）：截断地址 + 全址 title +
    // 钱包类型（master 签名器展示名）+ explorer 外链
    const identity = getByTestId("account-popover-address");
    expect(identity.querySelector(`[title="${MASTER}"]`)).toBeTruthy();
    expect(identity.textContent).toContain("Sigla App");
    const explorer = getByTestId("account-popover-address-explorer");
    expect(explorer.getAttribute("href")).toContain(MASTER);
    expect(explorer.getAttribute("target")).toBe("_blank");

    // Ready = agent 已授权：交易状态行
    expect(getByTestId("account-popover-trading-status").textContent).toContain("Trading enabled");

    // Deposit 已启用：点击后调用 app 注入的充值回调
    const depositBtn = getByTestId("account-popover-deposit") as HTMLButtonElement;
    expect(depositBtn.disabled).toBe(false);
    fireEvent.click(depositBtn);
    expect(onOpenDeposit).toHaveBeenCalled();

    // Withdraw 已启用：点击后调用 app 注入的提现回调
    const withdrawBtn = getByTestId("account-popover-withdraw") as HTMLButtonElement;
    expect(withdrawBtn.disabled).toBe(false);
    fireEvent.click(withdrawBtn);
    expect(onOpenWithdraw).toHaveBeenCalled();

    // 设置入口指向账户管理页 /settings（取代旧死链 account/v2 · keyManagement/v2）
    const settings = getByTestId("account-popover-settings");
    expect(settings.getAttribute("href")).toBe("/zh-CN/settings");

    // 低频管理明细退到设置页：popover 不再渲染 builder fee 状态 / transfer 占位 / revoke
    expect(document.body.textContent).not.toContain("Builder Fee 已授权");
    expect(queryByTestId("account-popover-transfer-disabled")).toBeNull();
    expect(queryByTestId("account-popover-revoke-builder-fee")).toBeNull();
  });
});

describe("AccountPopover — trigger 标签", () => {
  it("trigger 显示截断地址", () => {
    currentState = {
      kind: "Ready",
      masterAddress: MASTER,
      agentAddress: AGENT,
      builderFeeApprovedTenthsOfBp: 50,
    };
    const { container } = renderPopover();

    expect(container.textContent).toContain(formatAddress(MASTER));
  });
});
