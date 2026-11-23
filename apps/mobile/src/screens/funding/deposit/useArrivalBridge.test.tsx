// 到账桥入 glue：只在用户点按时发桥（不自动发）、签名句柄是入金批次、确认面上取消回到 ready。
// 真 `useDeposit` / `useWalletUsdcBalance` / `useWalletNativeBalance`：余额读走测试 funds runtime 的 I/O 端口，
// 发桥走 master 句柄的 EIP-1193 provider 替身（`eth_sendTransaction` 由用例控制）。
import { act, type ReactNode } from "react";
import BigNumber from "bignumber.js";
import { createRoot } from "test-renderer";
import { decodeFunctionData, erc20Abi, getAddress, UserRejectedRequestError } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SessionWallet } from "@sigla/account";
import { createTestSessionWallet, TestAccountProvider } from "@sigla/account/testing";
import type { FundingRoute } from "@sigla/funds";
import { getFundingRoutes, resetFundsStores, TestFundsProvider } from "@sigla/funds/testing";
import type { Address } from "@sigla/shared-kernel";

import { platformRuntime } from "../../../boot/platformRuntime";
import { useArrivalBridge, type ArrivalBridge } from "./useArrivalBridge";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  /** 钱包 `eth_sendTransaction` 的作答（缺省一直不回 = 确认面 / 广播中）。 */
  send: vi.fn((_tx: unknown): Promise<unknown> => new Promise(() => undefined)),
  readUsdc: vi.fn(),
  readNative: vi.fn(),
}));

const ROUTE = getFundingRoutes(platformRuntime.network, "deposit", {
  depositRouteId: "legacy-bridge",
  withdrawalRouteId: "legacy-bridge",
}).find(
  (route): route is Extract<FundingRoute, { id: "legacy-bridge" }> => route.id === "legacy-bridge",
);
if (!ROUTE) throw new Error("legacy route missing");

const MASTER_ADDRESS = "0x7777777777777777777777777777777777777777" as Address;

/** master 发布句柄的 EIP-1193 替身：链 id 对齐 route，fee 读不到（交回钱包自估），发交易交给 `mocks.send`。 */
const provider = {
  request: ({ method, params }: { method: string; params?: readonly unknown[] | object }) => {
    if (method === "eth_chainId") return Promise.resolve(`0x${ROUTE.chainId.toString(16)}`);
    if (method === "eth_sendTransaction") {
      return mocks.send((params as unknown[])[0]);
    }
    return Promise.reject(new Error(`unexpected ${method}`));
  },
};
const MASTER: SessionWallet = createTestSessionWallet(MASTER_ADDRESS, "local", provider as never);

const views: ReturnType<typeof createRoot>[] = [];
afterEach(async () => {
  for (const view of views.splice(0)) await act(async () => view.unmount());
  mocks.send.mockReset();
  mocks.send.mockImplementation(() => new Promise(() => undefined));
  mocks.readUsdc.mockReset();
  mocks.readNative.mockReset();
  resetFundsStores();
});

function Providers({ children }: { readonly children: ReactNode }) {
  return (
    <TestAccountProvider account={MASTER_ADDRESS}>
      <TestFundsProvider
        io={{ readWalletUsdcBalance: mocks.readUsdc, readWalletNativeBalance: mocks.readNative }}
      >
        {children}
      </TestFundsProvider>
    </TestAccountProvider>
  );
}

async function mount(enabled = true) {
  mocks.readUsdc.mockResolvedValue(new BigNumber("10"));
  mocks.readNative.mockResolvedValue(new BigNumber("0.01"));
  let latest: ArrivalBridge | null = null;
  // 组件体内不能改写外层变量（React Compiler），经组件外的回调把每帧的值递出去。
  const capture = (value: ArrivalBridge): void => {
    latest = value;
  };
  function Probe() {
    capture(
      useArrivalBridge({
        wallet: MASTER,
        route: ROUTE as FundingRoute,
        cctpFeeUsdc: null,
        enabled,
      }),
    );
    return null;
  }
  const view = createRoot();
  views.push(view);
  await act(async () =>
    view.render(
      <Providers>
        <Probe />
      </Providers>,
    ),
  );
  // 余额查询经 react-query notifyManager（setTimeout 0）回推。
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return () => {
    if (latest === null) throw new Error("not rendered");
    return latest;
  };
}

/** 发出的桥交易：USDC `transfer(bridge, amount)`。 */
function sentTransfer(call = 0) {
  const tx = mocks.send.mock.calls[call]?.[0] as unknown as {
    from: string;
    to: string;
    data: `0x${string}`;
  };
  const decoded = decodeFunctionData({ abi: erc20Abi, data: tx.data });
  return { from: tx.from, to: tx.to, functionName: decoded.functionName, args: decoded.args };
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("useArrivalBridge", () => {
  it("到账即 ready，但不自动发桥；点按才以全部余额发一次", async () => {
    const current = await mount();

    expect(current().phase).toBe("ready");
    expect(mocks.send).not.toHaveBeenCalled();
    await act(async () => current().bridge());
    await flush();

    expect(mocks.send).toHaveBeenCalledTimes(1);
    // 签名方就是 master 发布句柄本身（金库 master 的原生确认面覆盖整批，SIGLA-1504）；金额 = 全部余额 10 USDC。
    expect(sentTransfer()).toEqual({
      from: MASTER_ADDRESS,
      to: ROUTE.balance.tokenAddress,
      functionName: "transfer",
      args: [getAddress(ROUTE.deposit.bridgeAddress), 10_000_000n],
    });
  });

  it("确认面 / 系统认证上取消 ⇒ reset 回到 ready", async () => {
    mocks.send.mockImplementation(() =>
      Promise.reject(new UserRejectedRequestError(new Error("rejected"))),
    );
    const current = await mount();
    await act(async () => current().bridge());
    await flush();

    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(current().phase).toBe("ready");
    expect(current().error).toBeNull();
  });

  it("其余失败保留错误（error 相位，供重试）", async () => {
    mocks.send.mockImplementation(() => Promise.reject(new Error("execution reverted")));
    const current = await mount();
    await act(async () => current().bridge());
    await flush();

    expect(current().phase).toBe("error");
    expect(current().error).not.toBeNull();
  });

  it("桥已在途 ⇒ 停轮询，再点不重复发", async () => {
    const current = await mount();
    await act(async () => current().bridge());
    await flush();

    expect(current().phase).toBe("bridging");
    await act(async () => current().bridge());
    await flush();
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it("未启用（失焦 / 有在途 Flow）⇒ 不轮询", async () => {
    await mount(false);
    expect(mocks.readUsdc).not.toHaveBeenCalled();
    expect(mocks.readNative).not.toHaveBeenCalled();
  });
});
