// @vitest-environment jsdom
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import type { WithdrawDestinationScreeningStatus } from "@sigla/funds";
import {
  defaultUsdcRouting,
  fundingRouteQuote,
  getDefaultFundingRoute,
  getFundingRoutes,
  rememberWithdrawDestination,
  resetFundsStores,
  TestFundsProvider,
} from "@sigla/funds/testing";
import type { Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { platformRuntime } from "@/boot/platformRuntime";
import { act, cleanup, render, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";

import { WithdrawForm } from "./WithdrawForm";

// 制裁闸是异步 info 查询：真 `useWithdrawDestinationScreening` 跑在测试 funds runtime 上，HL info
// `preTransferCheck` 按 `screening.status` 作答（checking = 一直不回、unavailable = 查询失败）。
const screening = vi.hoisted(() => ({
  status: "clear" as WithdrawDestinationScreeningStatus,
  calls: [] as { master: string; destination: string }[],
}));

function preTransferCheck({ user, source }: { user: string; source: string }) {
  screening.calls.push({ master: source, destination: user });
  const answer = { fee: "0", userExists: true, userHasSentTx: true };
  switch (screening.status) {
    case "checking":
      return new Promise<never>(() => undefined);
    case "unavailable":
      return Promise.reject(new Error("info unavailable"));
    case "sanctioned":
      return Promise.resolve({ ...answer, isSanctioned: true });
    default:
      return Promise.resolve({ ...answer, isSanctioned: false });
  }
}

/** 账户 / 平台 runtime（`TestAccountProvider`）+ 测试 funds runtime；rerender 也要包同一层。 */
function withFunds(ui: ReactElement) {
  return (
    <TestAccountProvider account={MASTER}>
      <TestFundsProvider io={{ info: { preTransferCheck } }}>{ui}</TestFundsProvider>
    </TestAccountProvider>
  );
}

/** 「上次用过的目的地址」走真 store：按测试平台 runtime 的当前网络记一笔。 */
function rememberLast(destination: string) {
  act(() =>
    rememberWithdrawDestination(
      createTestPlatformRuntime().network.getCurrentNetwork(),
      MASTER,
      destination as Address,
    ),
  );
}

beforeEach(() => {
  screening.status = "clear";
  screening.calls = [];
  resetFundsStores();
});

afterEach(cleanup);

// Asset / Chain 两个下拉现由宿主按 capability 投影传入（SIGLA-294）；表单测试固定喂 USDC 那一档。
const FUNDING_ASSET_PROPS = {
  asset: "USDC",
  assetOptions: [{ value: "USDC", label: "USDC" }] as const,
  onAssetChange: vi.fn(),
};
const WITHDRAW_ROUTES = getFundingRoutes(
  platformRuntime.network,
  "withdraw",
  defaultUsdcRouting(platformRuntime.network),
);
const MASTER = "0x1111111111111111111111111111111111111111";
const OTHER = "0x3333333333333333333333333333333333333333";
const WITHDRAW_ROUTE = getDefaultFundingRoute(WITHDRAW_ROUTES);
const WITHDRAW_ROUTE_PROPS = {
  masterAddress: MASTER,
  route: WITHDRAW_ROUTE,
  quote: fundingRouteQuote(WITHDRAW_ROUTE, "withdraw", null),
  routes: WITHDRAW_ROUTES,
};

describe("WithdrawForm MAX", () => {
  it("可用额保留 2 位向下展示，点 Max 填入完整的协议 safe maximum", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      withFunds(
        <WithdrawForm
          {...FUNDING_ASSET_PROPS}
          {...WITHDRAW_ROUTE_PROPS}
          destinationMode="connected-wallet"
          maxUsdc={new BigNumber("528.135031")}
          network="mainnet"
          pending={false}
          error={null}
          onSubmit={onSubmit}
        />,
      ),
    );

    expect(screen.getByText("528.13 USDC available")).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "Max" }));

    expect((screen.getByPlaceholderText("0.00") as HTMLInputElement).value).toBe("528.135031");

    await user.click(screen.getByRole("button", { name: "Withdraw 527.135031 USDC" }));
    expect(onSubmit).toHaveBeenCalledWith("528.135031", MASTER);
  });
});

describe("WithdrawForm pending label", () => {
  it("提交中 CTA 显示确认中且不可再点（签名进度由宿主的签名阶段页承载）", () => {
    render(
      withFunds(
        <WithdrawForm
          {...FUNDING_ASSET_PROPS}
          {...WITHDRAW_ROUTE_PROPS}
          destinationMode="connected-wallet"
          maxUsdc={new BigNumber("100")}
          network="mainnet"
          pending
          error={null}
          onSubmit={vi.fn()}
        />,
      ),
    );

    const cta = screen.getByRole("button", { name: "Confirming withdrawal…" }) as HTMLButtonElement;
    expect(cta.disabled).toBe(true);
  });
});

function renderForm(
  props: Partial<React.ComponentProps<typeof WithdrawForm>> = {},
): ReturnType<typeof vi.fn> {
  const onSubmit = vi.fn();
  render(
    withFunds(
      <WithdrawForm
        {...FUNDING_ASSET_PROPS}
        {...WITHDRAW_ROUTE_PROPS}
        destinationMode="custom"
        maxUsdc={new BigNumber("100")}
        network="mainnet"
        pending={false}
        error={null}
        onSubmit={onSubmit}
        defaultAmount="10"
        {...props}
      />,
    ),
  );
  return onSubmit;
}

function submitButton(): HTMLButtonElement {
  return screen.getByTestId("withdraw-submit") as HTMLButtonElement;
}

function destinationInput(): HTMLInputElement {
  return screen.getByRole("textbox", { name: "Destination address" }) as HTMLInputElement;
}

describe("WithdrawForm 目的地：外部钱包（ADR-0160）", () => {
  it("固定显示已连钱包，没有输入框，不走制裁闸；提交目的地 = 已连钱包", async () => {
    const user = userEvent.setup();
    const onSubmit = renderForm({ destinationMode: "connected-wallet" });

    expect(screen.getByTestId("withdraw-destination").textContent).toContain("Connected wallet");
    expect(screen.queryByTestId("withdraw-destination-input")).toBeNull();
    expect(screen.getByTestId("withdraw-summary-destination").textContent).toBe(MASTER);
    expect(screening.calls).toEqual([]);

    await user.click(submitButton());
    expect(onSubmit).toHaveBeenCalledWith("10", MASTER);
  });
});

describe("WithdrawForm 目的地：内嵌钱包（ADR-0160）", () => {
  it("无默认值：空输入不可提交，CTA 提示填写目的地址", () => {
    renderForm();

    expect(destinationInput().value).toBe("");
    expect(screen.queryByText("Connected wallet")).toBeNull();
    expect(submitButton().disabled).toBe(true);
    expect(submitButton().textContent).toBe("Enter a destination address");
  });

  it("上次用过的地址晚于挂载才恢复：仍会预填；用户动过输入框后不再被覆盖", async () => {
    const user = userEvent.setup();
    const props = {
      ...FUNDING_ASSET_PROPS,
      ...WITHDRAW_ROUTE_PROPS,
      destinationMode: "custom" as const,
      maxUsdc: new BigNumber("100"),
      network: "mainnet" as const,
      pending: false,
      error: null,
      onSubmit: vi.fn(),
    };
    const { rerender } = render(withFunds(<WithdrawForm {...props} />));
    expect(destinationInput().value).toBe("");

    rememberLast(OTHER);
    rerender(withFunds(<WithdrawForm {...props} />));
    expect(destinationInput().value).toBe(OTHER);

    await user.clear(destinationInput());
    rememberLast(MASTER);
    rerender(withFunds(<WithdrawForm {...props} />));
    expect(destinationInput().value).toBe("");
  });

  it("预填上次用过的地址；校验与制裁闸都过后可提交，目的地即所填地址并在 summary 显示完整地址", async () => {
    const user = userEvent.setup();
    const onSubmit = renderForm({ defaultDestination: OTHER });

    expect(destinationInput().value).toBe(OTHER);
    await waitFor(() =>
      expect(screen.getByTestId("withdraw-summary-destination").textContent).toBe(OTHER),
    );
    expect(screening.calls.at(-1)).toEqual({ master: MASTER, destination: OTHER });
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    await user.click(submitButton());
    expect(onSubmit).toHaveBeenCalledWith("10", OTHER);
  });

  it("格式错误：显示错误、不查制裁、不可提交", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.type(destinationInput(), "0x1234");

    expect(
      screen.getByText(
        "Enter a valid address (0x followed by 40 hex characters). Check for typos.",
      ),
    ).toBeTruthy();
    expect(screening.calls).toEqual([]);
    expect(submitButton().disabled).toBe(true);
  });

  it.each([
    [
      "零地址",
      "0x0000000000000000000000000000000000000000",
      "This is the zero address. Funds sent here are lost.",
    ],
    [
      "HyperCore system address",
      "0x2222222222222222222222222222222222222222",
      "This is a Hyperliquid system address, not a wallet. Funds sent here are lost.",
    ],
    [
      "bridge 合约",
      createTestPlatformRuntime().network.getLegacyBridgeAddress(),
      "This is a bridge contract, not a wallet. Funds sent here are lost.",
    ],
    [
      "USDC 合约",
      createTestPlatformRuntime().network.getCircleUsdcAddress(),
      "This is the USDC token contract, not a wallet. Funds sent here are lost.",
    ],
  ])("硬拦截 %s：显示原因、不可提交", (_name, address, message) => {
    renderForm({ defaultDestination: address });

    expect(screen.getByText(message)).toBeTruthy();
    expect(submitButton().disabled).toBe(true);
  });

  it("填自己的 master：硬拦截（会被自动桥回），不可提交、不查制裁闸", () => {
    const onSubmit = renderForm({ defaultDestination: MASTER });

    expect(
      screen.getByText(
        "Withdrawing to yourself is not allowed because it would automatically trigger a deposit. Please enter a different address.",
      ),
    ).toBeTruthy();
    expect(screen.queryByTestId("withdraw-destination-own-master")).toBeNull();
    expect(submitButton().disabled).toBe(true);
    expect(screening.calls).toEqual([]);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("上次地址恰为自身 master（老数据）：预填后直接显示拦截，不可提交", () => {
    rememberLast(MASTER);
    renderForm({ defaultDestination: undefined });

    expect(screen.getByText(/Withdrawing to yourself is not allowed/)).toBeTruthy();
    expect(submitButton().disabled).toBe(true);
  });

  it("制裁查询中：提交按钮 loading 且不可用", () => {
    screening.status = "checking";
    renderForm({ defaultDestination: OTHER });

    expect(submitButton().disabled).toBe(true);
    expect(submitButton().textContent).toBe("Checking address…");
  });

  it("制裁命中：拦截并说明该地址不能接收提现", async () => {
    screening.status = "sanctioned";
    renderForm({ defaultDestination: OTHER });

    expect(await screen.findByTestId("withdraw-destination-sanctioned")).toBeTruthy();
    // 被拦的地址不当作目的地展示在 summary 里
    expect(screen.queryByTestId("withdraw-summary-destination")).toBeNull();
    expect(submitButton().disabled).toBe(true);
  });

  it("制裁查询失败：fail closed，文案与命中区分，可重试", async () => {
    const user = userEvent.setup();
    screening.status = "unavailable";
    renderForm({ defaultDestination: OTHER });

    // 真 hook 带一次重试（~1s）后才落 unavailable。
    expect(
      await screen.findByTestId("withdraw-destination-unavailable", {}, { timeout: 4000 }),
    ).toBeTruthy();
    expect(screen.queryByTestId("withdraw-destination-sanctioned")).toBeNull();
    expect(submitButton().disabled).toBe(true);

    const before = screening.calls.length;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screening.calls.length).toBeGreaterThan(before));
  });
});
