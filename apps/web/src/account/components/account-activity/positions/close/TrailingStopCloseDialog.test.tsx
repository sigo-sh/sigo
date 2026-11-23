// @vitest-environment jsdom
/**
 * 持仓行 Trailing 平仓弹窗（SIGLA-541）—— 入口打开后的形态与提交出去的命令。
 *
 * 门控与票裁决的覆盖在 `contexts/perps/.../usePositionCloseAction.test.tsx`，这里只测壳：
 * 只读头 / `%`↔`USDC` 双档与快捷值 / Size 预填满仓 / 无 Reduce Only 开关 / 提交命令内容。
 * 走真实 perps 平仓票，只替换票据的写口（提交替身），在 adapter 处截获票构造好的写命令 vars。
 */
import { createContext, use, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  type AccountContextValue,
} from "@sigla/account";
import { PerpsRuntimeProvider } from "@sigla/perps";
import {
  createFakePerpsRuntimeDeps,
  PerpMarket,
  PerpsOrderSubmissionStubContext,
  Position,
  type PerpsOrderReceipt,
} from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { TrailingStopCloseDialog } from "./TrailingStopCloseDialog";

/** 捕获票交给反馈 adapter 的写命令 vars（不触发真实 mutation）。 */
const CommandContext = createContext<{ readonly confirm: (vars: unknown) => void }>({
  confirm: () => undefined,
});

const accepted: PerpsOrderReceipt = {
  status: "accepted",
  finality: "filled",
  tone: "success",
  code: "close.filled",
  params: {},
};

/** 写口换成 `@sigla/perps/testing` 的提交替身：截获票构造好的命令 vars、回喂受理回执（ADR-0187）。 */
function SubmissionStub({ children }: { readonly children: ReactNode }) {
  const captured = use(CommandContext);
  return (
    <PerpsOrderSubmissionStubContext
      value={{
        submit: (vars) => {
          captured.confirm(vars);
          return Promise.resolve(accepted);
        },
      }}
    >
      {children}
    </PerpsOrderSubmissionStubContext>
  );
}

// Radix Slider（RatioSlider）依赖 ResizeObserver，jsdom 无 → stub
globalThis.ResizeObserver = class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};
Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();
Element.prototype.scrollIntoView = vi.fn();
window.matchMedia = vi.fn().mockImplementation((q: string) => ({
  matches: false,
  media: q,
  onchange: null,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  dispatchEvent: vi.fn(),
}));

const readyAuth = {
  state: {
    kind: "Ready",
    masterAddress: asAddress("0x1111111111111111111111111111111111111111"),
    agentAddress: asAddress("0x2222222222222222222222222222222222222222"),
    builderFeeApprovedTenthsOfBp: 5,
  },
  masterWallet: {
    address: asAddress("0x1111111111111111111111111111111111111111"),
    custody: "local",
  },
  enable: { pending: false, step: null, phase: null, error: null },
  enableTrading: async () => true,
  connect: () => {},
} as unknown as AccountContextValue;

function btcMarket(): PerpMarket {
  return new PerpMarket({
    coin: "BTC",
    assetIndex: 0,
    szDecimals: 3,
    maxLeverage: 50,
    onlyIsolated: false,
    isDelisted: false,
  });
}

function shortPos(): Position {
  return new Position({
    coin: "BTC",
    signedSize: "-0.1",
    entryPrice: "100000",
    leverage: 20,
    marginMode: "isolated",
    liquidationPrice: "120000",
  });
}

function renderDialog(
  confirm: (vars: unknown) => void = () => undefined,
  overrides?: {
    readonly market?: PerpMarket;
    readonly position?: Position;
    readonly markPx?: string;
  },
) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <RuntimeRegistryProvider
        create={() => [bindRuntime(platformRuntimeSlot, createTestPlatformRuntime())]}
      >
        <PerpsRuntimeProvider deps={createFakePerpsRuntimeDeps()}>
          <AccountSessionProvider value={readyAuth}>
            <TradingWriteIntentProvider renderExplainer={() => null}>
              <CommandContext value={{ confirm }}>
                <SubmissionStub>
                  <TrailingStopCloseDialog
                    position={overrides?.position ?? shortPos()}
                    market={overrides?.market ?? btcMarket()}
                    markPx={overrides?.markPx ?? "101000"}
                    onOpenChange={() => undefined}
                  />
                </SubmissionStub>
              </CommandContext>
            </TradingWriteIntentProvider>
          </AccountSessionProvider>
        </PerpsRuntimeProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("TrailingStopCloseDialog", () => {
  it("只读头铺出 Position / Entry / Mark / Liq，Size 预填满仓", () => {
    renderDialog();
    expect(screen.getByTestId("trailing-close-position").textContent).toContain("BTC");
    expect(screen.getByTestId("trailing-close-entry").textContent).toContain("100,000");
    expect(screen.getByTestId("trailing-close-mark").textContent).toContain("101,000");
    expect(screen.getByTestId("trailing-close-liq").textContent).toContain("120,000");
    expect(screen.getByTestId<HTMLInputElement>("trailing-close-size-input").value).toBe("0.1");
  });

  it("说明句、底部解释句与强平价缺省 N/A（SIGLA-1225）", () => {
    renderDialog(undefined, {
      position: new Position({
        coin: "BTC",
        signedSize: "-0.1",
        entryPrice: "100000",
        leverage: 20,
        marginMode: "cross",
        liquidationPrice: null,
      }),
    });
    expect(screen.getByTestId("trailing-close-description").textContent).toBe(
      "This will close the position once the price retraces by the amount set.",
    );
    expect(screen.getByTestId("trailing-close-explainer").textContent).toBe(
      "When the mark price retraces by -- from the best price recorded since activation, a Stop Market Order will be placed to close the position.",
    );
    expect(screen.getByTestId("trailing-close-liq").textContent).toBe("N/A");
    // Mark 有值时照常显示；无值才是 `—`（加载中语义）
    expect(screen.getByTestId("trailing-close-mark").textContent).toContain("101,000");

    fireEvent.click(screen.getByTestId("trailing-close-retracement-preset-5"));
    expect(screen.getByTestId("trailing-close-explainer").textContent).toContain(
      "retraces by 5% from",
    );
  });

  it("Entry / Liq 各自以自身量级定小数位，不被 mark 的位数舍掉有效位（SIGLA-1306）", () => {
    renderDialog(undefined, {
      position: new Position({
        coin: "BTC",
        signedSize: "-0.1",
        entryPrice: "82493.0",
        leverage: 20,
        marginMode: "isolated",
        liquidationPrice: "4204.4",
      }),
      markPx: "82100",
    });

    expect(screen.getByTestId("trailing-close-entry").textContent).toContain("82,493");
    expect(screen.getByTestId("trailing-close-mark").textContent).toContain("82,100");
    // 强平价（4,204.4）与 mark（82,100）量级不同——旧实现共用 mark 绑定的 formatter 会把
    // Liq 舍到 mark 的 0 位小数（印成 "4,204"），这里断言不丢有效位。
    expect(screen.getByTestId("trailing-close-liq").textContent).toContain("4,204.4");
  });

  it("`%` 档带 5% / 10% 快捷值，点了填进回撤输入", () => {
    renderDialog();
    fireEvent.click(screen.getByTestId("trailing-close-retracement-preset-10"));
    expect(screen.getByTestId<HTMLInputElement>("trailing-close-retracement-input").value).toBe(
      "10",
    );
  });

  it("没有 Reduce Only 开关——reduce-only 由入口隐含", () => {
    renderDialog();
    expect(screen.queryByText("Reduce Only")).toBeNull();
  });

  it("Activation Price 默认不勾且无输入框，勾了才出现", () => {
    renderDialog();
    expect(screen.queryByTestId("trailing-close-activation-input")).toBeNull();
    fireEvent.click(screen.getByTestId("trailing-close-activation-checkbox"));
    expect(screen.queryByTestId("trailing-close-activation-input")).not.toBeNull();
  });

  it("提交把回撤 / 单位 / 满仓 size / activationPrice=null 交给内核命令", async () => {
    const confirm = vi.fn();
    renderDialog(confirm);
    fireEvent.click(screen.getByTestId("trailing-close-retracement-preset-5"));
    fireEvent.click(screen.getByTestId("trailing-close-submit"));
    await waitFor(() =>
      expect(confirm).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "trailingStop",
          side: "buy",
          size: "0.1",
          retracement: { kind: "percent", percent: "5" },
          activationPrice: null,
          reduceOnly: true,
        }),
      ),
    );
  });

  it("勾了 Activation Price 后其值随命令带出", async () => {
    const confirm = vi.fn();
    renderDialog(confirm);
    fireEvent.click(screen.getByTestId("trailing-close-retracement-preset-5"));
    fireEvent.click(screen.getByTestId("trailing-close-activation-checkbox"));
    fireEvent.change(screen.getByTestId("trailing-close-activation-input"), {
      target: { value: "99000" },
    });
    fireEvent.click(screen.getByTestId("trailing-close-submit"));
    await waitFor(() =>
      expect(confirm).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "trailingStop",
          activationPrice: "99000",
          retracement: { kind: "percent", percent: "5" },
        }),
      ),
    );
  });

  it("激活价键入门：BTC szDecimals=3 ⇒ 2 位小数，非法串留在上一个合法值", () => {
    renderDialog(vi.fn());
    fireEvent.click(screen.getByTestId("trailing-close-activation-checkbox"));
    const input = screen.getByTestId("trailing-close-activation-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "600.12" } });
    expect(input.value).toBe("600.12");
    for (const invalid of ["600.123", "abc", "-1"]) {
      fireEvent.change(input, { target: { value: invalid } });
      expect(input.value).toBe("600.12");
    }
  });
});
