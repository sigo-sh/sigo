// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, type PerpsMarginAdjustReceipt } from "@sigla/perps";
import {
  createTestPerpsRuntime,
  hlRejectError,
  hlTransportError,
  PerpMarket,
  Position,
} from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress, formatCapacityQuote, formatOfficialQuote } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { cleanup, render, screen, waitFor, within } from "@/platform/i18n/renderWithI18n.fixture";

import { MarginAdjustDialog } from "./MarginAdjustDialog";

// 票（裁决 + fields）与写动作都用真实现（fake perps runtime + 测试 signer）：SDK 写口
// `updateIsolatedMargin` 的回包 / 异常与在线态决定内核回执，这里只断言「回执交给 presenter」与
// 「按 writeReceiptDisposition 关 / 留窗」的映射（回执分类在内核单测）。
const updateIsolatedMargin = vi.fn<(params: unknown) => Promise<unknown>>();
let online = true;
const present = vi.fn<(receipt: PerpsMarginAdjustReceipt) => void>();
vi.mock("@/account/components/position-actions/useMarginAdjustReceiptPresenter", () => ({
  useMarginAdjustReceiptPresenter: () => ({ present }),
}));

globalThis.ResizeObserver = class {
  observe(): void {
    return;
  }
  unobserve(): void {
    return;
  }
  disconnect(): void {
    return;
  }
};

Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();
Element.prototype.scrollIntoView = vi.fn();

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

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

const position = new Position({
  coin: "ETH",
  signedSize: "0.1",
  entryPrice: "1900",
  leverage: 25,
  marginMode: "isolated",
  marginUsed: "52.419",
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  online = true;
});

const masterAddress = asAddress("0x1111111111111111111111111111111111111111");
const agentAddress = asAddress("0x2222222222222222222222222222222222222222");

function Providers({ children }: { readonly children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime({ isOnline: () => online })),
        ]}
      >
        <TestAccountProvider
          account={masterAddress}
          agent={agentAddress}
          signer={createTestTradingSigner({
            accountAddress: masterAddress,
            agentAddress,
            exchange: { updateIsolatedMargin },
          })}
        >
          <TradingWriteIntentProvider renderExplainer={() => null}>
            {children}
          </TradingWriteIntentProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

function renderDialog() {
  const onOpenChange = vi.fn();
  render(
    <Providers>
      <MarginAdjustDialog
        target={{ position, market }}
        markPx="2000"
        maxAddable={new BigNumber("528.1586")}
        collateralSymbol="USDC"
        onOpenChange={onOpenChange}
      />
    </Providers>,
  );
  return { onOpenChange };
}

describe("MarginAdjustDialog", () => {
  it("Add 初态渲染官方说明、单一 USDC 标记与 2 位可用额，空值和零值禁用 Confirm", async () => {
    const user = userEvent.setup();
    renderDialog();

    const dialog = screen.getByRole("dialog");
    expect(
      screen.getByText(
        "Decrease the chance of liquidation by adding more margin or remove excess margin to use for other positions.",
      ),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("combobox", { name: "Margin mode" })).getByText("Add"),
    ).toBeTruthy();
    expect(screen.getByText("Current margin for ETH-USDC")).toBeTruthy();
    // 两列**分属不同的门**（ADR-0132 / SIGLA-738）：
    // 当前保证金是只读镜像值 → HALF_UP（52.419 → 52.42），与 portfolio 面同一笔钱逐位一致；
    // 可加额是容量上限 → FLOOR（528.1586 → 528.15），向上会让用户照显示值提交超额。
    expect(screen.getByText(`${formatOfficialQuote("52.419")} USDC`)).toBeTruthy();
    expect(screen.getByText("52.42 USDC")).toBeTruthy();
    expect(screen.getByText("Margin available to add")).toBeTruthy();
    expect(screen.getByText(`${formatCapacityQuote("528.1586")} USDC`)).toBeTruthy();
    expect(screen.getByText("528.15 USDC")).toBeTruthy();
    expect(within(dialog).queryByText(/\$/)).toBeNull();
    expect(within(dialog).queryByText("Est. Liquidation Price")).toBeNull();

    const submit = screen.getByRole<HTMLButtonElement>("button", { name: "Confirm" });
    expect(submit.disabled).toBe(true);
    await user.type(screen.getByRole("textbox", { name: "Amount" }), "0");
    expect(submit.disabled).toBe(true);
  });

  it("切换 Remove 会清空金额并更新 available label", async () => {
    const user = userEvent.setup();
    renderDialog();

    const amount = screen.getByRole<HTMLInputElement>("textbox", { name: "Amount" });
    await user.type(amount, "10");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Confirm" }).disabled).toBe(false);

    await user.click(screen.getByRole("combobox", { name: "Margin mode" }));
    await user.click(await screen.findByRole("option", { name: "Remove" }));
    expect(amount.value).toBe("");
    expect(screen.getByText("Margin available to remove")).toBeTruthy();
    expect(screen.getByText("32.41 USDC")).toBeTruthy();
  });

  // ADR-0311 / ADR-0204：回执交 presenter；受理关窗，被拒 / 未发出 / 结果不明留窗。
  it.each([
    {
      name: "受理 ⇒ 关窗",
      arrange: () =>
        updateIsolatedMargin.mockResolvedValue({ status: "ok", response: { type: "default" } }),
      expected: { status: "accepted", code: "marginAdjust.added" },
      closes: true,
    },
    {
      name: "HL 拒 ⇒ 留窗",
      arrange: () => updateIsolatedMargin.mockRejectedValue(hlRejectError("Insufficient margin")),
      expected: { status: "rejected", code: "marginAdjust.rejected" },
      closes: false,
    },
    {
      name: "未发出（离线）⇒ 留窗",
      arrange: () => {
        online = false;
      },
      expected: { status: "notSent", code: "submission.offline" },
      closes: false,
    },
    {
      name: "结果不明 ⇒ 留窗",
      arrange: () => updateIsolatedMargin.mockRejectedValue(hlTransportError("fetch failed")),
      expected: { status: "unknown", code: "submission.unknown" },
      closes: false,
    },
  ])("$name", async ({ arrange, expected, closes }) => {
    arrange();
    const user = userEvent.setup();
    const { onOpenChange } = renderDialog();

    await user.type(screen.getByRole("textbox", { name: "Amount" }), "10");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(present).toHaveBeenCalledWith(expect.objectContaining(expected)));
    if (closes) expect(onOpenChange).toHaveBeenCalledWith(false);
    else expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("% 小框与金额双向联动：填 50 → 金额为可加额一半；改金额 → 小框回落整数投影", async () => {
    const user = userEvent.setup();
    renderDialog();

    const amount = screen.getByRole<HTMLInputElement>("textbox", { name: "Amount" });
    const percent = screen.getByRole<HTMLInputElement>("textbox", { name: "Percent" });
    expect(percent.value).toBe("0");

    await user.clear(percent);
    await user.type(percent, "50");
    expect(percent.value).toBe("50");
    expect(amount.value).toBe("264.0793");

    await user.clear(amount);
    await user.type(amount, "132.03965");
    expect(percent.value).toBe("25");
  });

  it("金额超过可加额：不夹取、保留原串，给出原因并禁用 Confirm（SIGLA-1226）", async () => {
    const user = userEvent.setup();
    renderDialog();

    const amount = screen.getByRole<HTMLInputElement>("textbox", { name: "Amount" });
    await user.type(amount, "99999999");
    expect(amount.value).toBe("99999999");
    expect(screen.getByTestId("margin-adjust-over-max").textContent).toBe(
      "Amount exceeds the maximum",
    );
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Confirm" }).disabled).toBe(true);
  });

  it("6dp 取整为 0 的加仓金额不可提交（与写路径同一裁决）", async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.type(screen.getByRole("textbox", { name: "Amount" }), "0.0000001");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Confirm" }).disabled).toBe(true);
  });
});
