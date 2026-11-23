// @vitest-environment jsdom
/**
 * EnableTradingExplainer —— 说明窗步数自适应（CONTEXT「这次要签的 1~2 道授权」）。
 * 渲染的授权步骤随本次连签序列 `steps` 自适应：NeedsBuilderFee → 只 builder fee 一步。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ChainSwitchError } from "@sigla/account/testing";
import { setDisplayVerboseErrors } from "@sigla/trade-settings";

import { EnableTradingExplainer } from "./EnableTradingExplainer";

// apps/web vitest 用 @lingui babel-macro 把 <Trans> 宏转成 @lingui/react 运行时组件，故用
// I18nProvider 包裹而非 mock 宏（激活空 en-US catalog，Trans 回退源文本，断言业务文案/步数不变）。
beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});
const renderWithI18n = (node: ReactNode) => render(<I18nProvider i18n={i18n}>{node}</I18nProvider>);

// uikit Dialog → useIsMobile → window.matchMedia，jsdom 无，需 stub。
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

const noop = () => undefined;
const baseProps = {
  activeStep: "idle" as const,
  phase: null,
  isPending: false,
  error: null,
  needsDeposit: false,
  canCancel: false,
  onCancel: noop,
  cancelled: false,
};

describe("EnableTradingExplainer — 步数自适应", () => {
  beforeEach(() => {
    setDisplayVerboseErrors(false);
  });
  it.each([
    ["switchingChain", "Switch network in your wallet"],
    ["awaitingSignature", "Confirm in your wallet"],
    ["submitting", "Submitting…"],
  ] as const)("external %s 子相位展示真实 operation 文案", (phase, expected) => {
    renderWithI18n(
      <EnableTradingExplainer
        open
        onOpenChange={noop}
        onConfirm={noop}
        signsSilently={false}
        steps={["agent", "builderFee"]}
        {...baseProps}
        activeStep="agent"
        phase={phase}
        isPending
      />,
    );

    const confirm = screen.getByTestId("enable-trading-explainer-confirm") as HTMLButtonElement;
    expect(confirm.textContent).toContain(expected);
    expect(confirm.disabled).toBe(true);
  });

  it.each(["switchingChain", "awaitingSignature"] as const)(
    "embedded %s 不显示钱包交互提示",
    (phase) => {
      renderWithI18n(
        <EnableTradingExplainer
          open
          onOpenChange={noop}
          onConfirm={noop}
          signsSilently
          steps={["agent"]}
          {...baseProps}
          activeStep="agent"
          phase={phase}
          isPending
        />,
      );

      const label = screen.getByTestId("enable-trading-explainer-confirm").textContent;
      expect(label).toContain("Enabling trading…");
      expect(label).not.toContain("wallet");
    },
  );

  it("external 两次确认在同一组件中逐次进入 awaitingSignature 与 submitting", () => {
    const props = {
      open: true,
      onOpenChange: noop,
      onConfirm: noop,
      signsSilently: false,
      steps: ["agent", "builderFee"] as const,
      isPending: true,
      error: null,
      needsDeposit: false,
      canCancel: false,
      onCancel: noop,
      cancelled: false,
    };
    const { rerender } = renderWithI18n(
      <EnableTradingExplainer {...props} activeStep="agent" phase="awaitingSignature" />,
    );
    const label = () => screen.getByTestId("enable-trading-explainer-confirm").textContent;

    expect(label()).toContain("Confirm in your wallet (1/2)");
    rerender(
      <I18nProvider i18n={i18n}>
        <EnableTradingExplainer {...props} activeStep="agent" phase="submitting" />
      </I18nProvider>,
    );
    expect(label()).toContain("Submitting… (1/2)");
    rerender(
      <I18nProvider i18n={i18n}>
        <EnableTradingExplainer {...props} activeStep="builderFee" phase="awaitingSignature" />
      </I18nProvider>,
    );
    expect(label()).toContain("Confirm in your wallet (2/2)");
    rerender(
      <I18nProvider i18n={i18n}>
        <EnableTradingExplainer {...props} activeStep="builderFee" phase="submitting" />
      </I18nProvider>,
    );
    expect(label()).toContain("Submitting… (2/2)");
  });

  it("步骤条按连签进度标状态：前一道已批准、当前道签名中，签名中仍可关窗", () => {
    renderWithI18n(
      <EnableTradingExplainer
        open
        onOpenChange={noop}
        onConfirm={noop}
        signsSilently={false}
        steps={["agent", "builderFee"]}
        {...baseProps}
        activeStep="builderFee"
        phase="awaitingSignature"
        isPending
      />,
    );

    const [agent, builderFee] = screen.getAllByRole("listitem");
    expect(agent?.textContent).toContain("Approved");
    expect(agent?.getAttribute("aria-current")).toBeNull();
    expect(builderFee?.textContent).toContain("Confirm in wallet");
    expect(builderFee?.getAttribute("aria-current")).toBe("step");
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });

  it("可放弃等待时主按钮下出现 Cancel request，点击交给 onCancel", () => {
    const onCancel = vi.fn();
    renderWithI18n(
      <EnableTradingExplainer
        open
        onOpenChange={noop}
        onConfirm={noop}
        signsSilently={false}
        steps={["agent", "builderFee"]}
        {...baseProps}
        activeStep="agent"
        phase="awaitingSignature"
        isPending
        canCancel
        onCancel={onCancel}
      />,
    );

    const cancel = screen.getByTestId("enable-trading-explainer-cancel");
    expect(cancel.textContent).toBe("Cancel request");
    fireEvent.click(cancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("enable-trading-explainer-cancelled")).toBeNull();
  });

  it("放弃后提示去钱包里拒掉旧请求，主按钮回到可确认", () => {
    renderWithI18n(
      <EnableTradingExplainer
        open
        onOpenChange={noop}
        onConfirm={noop}
        signsSilently={false}
        steps={["agent", "builderFee"]}
        {...baseProps}
        cancelled
      />,
    );

    expect(screen.getByTestId("enable-trading-explainer-cancelled").textContent).toContain(
      "reject it there",
    );
    expect(screen.queryByTestId("enable-trading-explainer-cancel")).toBeNull();
    expect(screen.getByTestId("enable-trading-explainer-confirm").textContent).toContain(
      "Confirm & Enable",
    );
  });

  it("未在签时各道均为待签，不显示状态文字", () => {
    renderWithI18n(
      <EnableTradingExplainer
        open
        onOpenChange={noop}
        onConfirm={noop}
        signsSilently={false}
        steps={["agent", "builderFee"]}
        {...baseProps}
      />,
    );

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.textContent).not.toContain("Approved");
      expect(item.getAttribute("aria-current")).toBeNull();
    }
    expect(screen.getByText(/confirm twice/)).toBeTruthy();
  });

  it("steps=[builderFee]（NeedsBuilderFee）→ 只展示手续费一步，不展示「授权交易代理」", () => {
    renderWithI18n(
      <EnableTradingExplainer
        open
        onOpenChange={noop}
        onConfirm={noop}
        signsSilently
        steps={["builderFee"]}
        {...baseProps}
      />,
    );

    expect(screen.queryByText("Authorize trading agent")).toBeNull();
    expect(screen.getByText("Approve builder fee")).toBeTruthy();
  });

  it("needsDeposit 错误 → 弹窗内展示激活引导，不透出底层 User 地址", () => {
    renderWithI18n(
      <EnableTradingExplainer
        open
        onOpenChange={noop}
        onConfirm={noop}
        signsSilently
        steps={["agent", "builderFee"]}
        {...baseProps}
        error={new Error("Must deposit before performing actions. User: 0xabc")}
        needsDeposit
      />,
    );

    expect(screen.getByTestId("enable-trading-explainer-error").textContent).toContain(
      "Account not activated",
    );
    expect(screen.getByTestId("enable-trading-explainer-error").textContent).toContain(
      "Deposit at least",
    );
    expect(screen.getByTestId("enable-trading-explainer-error").textContent).not.toContain("0xabc");
  });

  it("新呈现会话不渲染旧 Alert、Retry 或 Deposit 状态", () => {
    const error = new Error("Extra agent already used. User: 0xabc");
    const props = {
      open: true,
      onOpenChange: noop,
      onConfirm: noop,
      signsSilently: true,
      steps: ["agent"] as const,
      ...baseProps,
      error,
      needsDeposit: false,
      onOpenDeposit: noop,
    };
    const { rerender } = renderWithI18n(<EnableTradingExplainer {...props} />);

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();

    rerender(
      <I18nProvider i18n={i18n}>
        <EnableTradingExplainer {...props} needsDeposit />
      </I18nProvider>,
    );
    expect(screen.getByRole("button", { name: "Deposit USDC" })).toBeTruthy();

    rerender(
      <I18nProvider i18n={i18n}>
        <EnableTradingExplainer {...props} error={null} needsDeposit={false} />
      </I18nProvider>,
    );

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Confirm & Enable" })).toBeTruthy();
  });

  it("既有 Enable Trading 错误经闭合映射展示，不透出 HL 原文", () => {
    renderWithI18n(
      <EnableTradingExplainer
        open
        onOpenChange={noop}
        onConfirm={noop}
        signsSilently
        steps={["agent"]}
        {...baseProps}
        error={new Error("Extra agent already used. User: 0xabc")}
      />,
    );

    const error = screen.getByTestId("enable-trading-explainer-error");
    expect(error.textContent).toContain("This account already has an active trading agent");
    expect(error.textContent).not.toContain("0xabc");
  });

  it("切链失败展示统一壳文案，不透出 provider 原文", () => {
    renderWithI18n(
      <EnableTradingExplainer
        open
        onOpenChange={noop}
        onConfirm={noop}
        signsSilently={false}
        steps={["agent"]}
        {...baseProps}
        error={new ChainSwitchError(42161, { cause: new Error("provider secret") })}
      />,
    );

    const error = screen.getByTestId("enable-trading-explainer-error");
    expect(error.textContent).toContain("Network switch failed");
    expect(error.textContent).not.toContain("provider secret");
  });

  it("verbose 开启后保留授权摘要，并把净化后的底层原因作为次级详情", () => {
    setDisplayVerboseErrors(true);
    renderWithI18n(
      <EnableTradingExplainer
        open
        onOpenChange={noop}
        onConfirm={noop}
        signsSilently={false}
        steps={["agent"]}
        {...baseProps}
        error={new ChainSwitchError(42161, { cause: new Error("RPC unavailable") })}
      />,
    );

    const error = screen.getByTestId("enable-trading-explainer-error");
    expect(error.textContent).toContain("Network switch failed");
    expect(error.textContent).toContain("RPC unavailable");
  });
});
