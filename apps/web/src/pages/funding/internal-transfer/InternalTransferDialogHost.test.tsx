// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_MASTER_ADDRESS, TestAccountProvider } from "@sigla/account/testing";
import { TestFundsProvider } from "@sigla/funds/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { AccountSummary, createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { InternalTransferDialogHost } from "./InternalTransferDialogHost";

const mocks = vi.hoisted(() => ({
  accountMode: "default" as string | undefined,
  auth: {
    state: { kind: "Ready" },
    masterWallet: { address: "0xMASTER" } as { address: string } | null,
    refreshError: null as Error | null,
  },
  close: vi.fn(),
  /** 弹窗宿主读到的方向预设；null = 无预设（默认 perps→spot）。 */
  initialDirection: null as "spot-to-perps" | "perps-to-spot" | null,
  // HL exchange 写口 `usdClassTransfer`（测试 funds runtime 的 exchange 替身）：真 `useInternalTransfer` 经它提交。
  usdClassTransfer: vi.fn(),
  // spot 余额 HTTP 读口（`spotClearinghouseState` wire）：首拉与写后回读都落在这里。
  spotClearinghouseState: vi.fn(() => ({
    balances: [{ coin: "USDC", token: 0, total: "12.345678", hold: "0", entryNtl: "0" }],
  })),
}));

/** perps 账户摘要走真 `useAccountSummary`（fake perps runtime 摆 withdrawable）；写后回读挂在摘要 feed 的 `refreshAll` 上。 */
const ACCOUNT_SUMMARY = new AccountSummary({
  address: TEST_MASTER_ADDRESS,
  accountValue: "56.789012",
  totalMarginUsed: "0",
  withdrawable: "56.789012",
  positions: [],
});
let refreshPerpsSummary: ReturnType<typeof vi.spyOn> | undefined;
vi.mock("@/platform/auth", () => ({
  useHyperliquidAuth: () => mocks.auth,
  useOpenLoginDialog: () => vi.fn(),
}));
vi.mock("@/platform/shell/fundingDialogStore", () => ({
  useCloseFundingDialog: () => mocks.close,
  useFundingDialogOpen: () => true,
  useInternalTransferDirection: () => mocks.initialDirection,
}));
vi.mock("@sigla/uikit/ui/submit-toast", () => ({
  submitToast: async (options: { run: () => Promise<unknown> }) => {
    try {
      return await options.run();
    } catch {
      return undefined;
    }
  },
}));
/** HL 明确拒绝（回包 `status: "err"`）：真写路径据此把原文透给表单。 */
function hyperliquidRejection(message: string): Error {
  return Object.assign(new Error(message), { response: { status: "err", response: message } });
}

function renderHost(queryClient: QueryClient) {
  // account mode 走真 `useAccountMode`：未解析 = HL `userAbstraction` 一直不回。
  const userAbstraction = () =>
    mocks.accountMode === undefined
      ? new Promise<never>(() => undefined)
      : Promise.resolve(mocks.accountMode as never);
  const perps = createTestPerpsRuntime({ accountSummary: ACCOUNT_SUMMARY });
  refreshPerpsSummary = vi.spyOn(perps.account.summary, "refreshAll");
  return render(
    <TestAccountProvider
      account={TEST_MASTER_ADDRESS}
      custody={mocks.auth.masterWallet === null ? null : "local"}
      accountMode={{ info: { userAbstraction } }}
    >
      <TestFundsProvider
        queryClient={queryClient}
        io={{ exchange: { usdClassTransfer: mocks.usdClassTransfer } }}
      >
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(perpsRuntimeSlot, perps),
            bindRuntime(
              spotRuntimeSlot,
              createTestSpotRuntime({
                info: { spotClearinghouseState: () => mocks.spotClearinghouseState() },
              }),
            ),
          ]}
        >
          <InternalTransferDialogHost />
        </RuntimeRegistryProvider>
      </TestFundsProvider>
    </TestAccountProvider>,
  );
}

beforeEach(() => {
  mocks.accountMode = "default";
  mocks.auth.state = { kind: "Ready" };
  mocks.auth.masterWallet = { address: "0xMASTER" };
  mocks.auth.refreshError = null;
  mocks.initialDirection = null;
  mocks.close.mockReset();
  mocks.usdClassTransfer.mockReset();
  mocks.usdClassTransfer.mockResolvedValue({ status: "ok" });
  mocks.spotClearinghouseState.mockClear();
});

afterEach(cleanup);

describe("InternalTransferDialogHost", () => {
  it("master wallet 未就绪时不渲染可提交表单", () => {
    mocks.auth.masterWallet = null;
    renderHost(new QueryClient());

    expect(screen.getByTestId("internal-transfer-preparing")).toBeTruthy();
    expect(screen.queryByTestId("internal-transfer-submit")).toBeNull();
  });

  // 两个模式各自独立 render：原先靠一次 rerender 顺带换掉 QueryClient 实例来驱动重算，
  // 那是对 `useQueryClient()` 身份变化的偶然依赖——组件不再读 query client 后即失效。
  it("账户模式未解析时不渲染可提交表单", () => {
    mocks.accountMode = undefined;
    renderHost(new QueryClient());

    expect(screen.getByTestId("internal-transfer-preparing")).toBeTruthy();
    expect(screen.queryByTestId("internal-transfer-submit")).toBeNull();
  });

  it("账户模式已统一时不渲染可提交表单", async () => {
    mocks.accountMode = "unifiedAccount";
    renderHost(new QueryClient());

    expect(await screen.findByTestId("internal-transfer-unavailable")).toBeTruthy();
    expect(screen.queryByTestId("internal-transfer-submit")).toBeNull();
  });

  // SIGLA-1802：无预设首开必须三者同源（默认 perps→spot），不能只测翻向后才自洽。
  it("无预设首开：路由行 From Perps、可用额取 perps withdrawable、提交 direction=perps-to-spot", async () => {
    renderHost(new QueryClient());

    expect((await screen.findByTestId("internal-transfer-route-from")).textContent).toContain(
      "Perps",
    );
    expect(screen.getByTestId("internal-transfer-route-to").textContent).toContain("Spot");
    // 金额井 available = perps withdrawable（56.789012 → capacity floor），不是 spot 的 12.345678。
    expect(screen.getByText(/56\.78\s+USDC\s+available/)).toBeTruthy();

    fireEvent.change(screen.getByTestId("internal-transfer-amount-input"), {
      target: { value: "5" },
    });
    fireEvent.click(screen.getByTestId("internal-transfer-submit"));

    await waitFor(() =>
      expect(mocks.usdClassTransfer).toHaveBeenCalledWith({ amount: "5", toPerp: false }),
    );
  });

  it("spot-to-perps 预设首开：路由行 From Spot、可用额取 spot、提交方向不变（SIGLA-1282）", async () => {
    mocks.initialDirection = "spot-to-perps";
    renderHost(new QueryClient());

    expect((await screen.findByTestId("internal-transfer-route-from")).textContent).toContain(
      "Spot",
    );
    expect(screen.getByTestId("internal-transfer-route-to").textContent).toContain("Perps");
    expect(await screen.findByText(/12\.34\s+USDC\s+available/)).toBeTruthy();

    fireEvent.change(screen.getByTestId("internal-transfer-amount-input"), {
      target: { value: "5" },
    });
    fireEvent.click(screen.getByTestId("internal-transfer-submit"));

    await waitFor(() =>
      expect(mocks.usdClassTransfer).toHaveBeenCalledWith({ amount: "5", toPerp: true }),
    );
  });

  it("成功后刷新 Perps 与 Spot 余额并关闭 modal", async () => {
    renderHost(new QueryClient());
    // 冷启动首拉一份 spot 快照；之后的调用只可能来自写后回读。
    await waitFor(() => expect(mocks.spotClearinghouseState).toHaveBeenCalledTimes(1));
    await screen.findByTestId("internal-transfer-amount-input");

    fireEvent.change(screen.getByTestId("internal-transfer-amount-input"), {
      target: { value: "5" },
    });
    fireEvent.click(screen.getByTestId("internal-transfer-submit"));

    await waitFor(() => expect(mocks.close).toHaveBeenCalledTimes(1));
    expect(mocks.usdClassTransfer).toHaveBeenCalledWith({ amount: "5", toPerp: false });
    expect(refreshPerpsSummary).toHaveBeenCalled();
    expect(mocks.spotClearinghouseState).toHaveBeenCalledTimes(2);
  });

  it("失败后保留输入、显示错误且允许重试", async () => {
    mocks.usdClassTransfer.mockRejectedValueOnce(hyperliquidRejection("Insufficient balance"));
    renderHost(new QueryClient());

    fireEvent.change(await screen.findByTestId("internal-transfer-amount-input"), {
      target: { value: "5" },
    });
    fireEvent.click(screen.getByTestId("internal-transfer-submit"));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("Insufficient balance"),
    );
    expect((screen.getByTestId("internal-transfer-amount-input") as HTMLInputElement).value).toBe(
      "5",
    );
    expect(mocks.close).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("internal-transfer-submit"));
    await waitFor(() => expect(mocks.usdClassTransfer).toHaveBeenCalledTimes(2));
  });
});
