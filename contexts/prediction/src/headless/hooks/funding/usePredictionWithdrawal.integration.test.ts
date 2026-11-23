// @vitest-environment jsdom
/**
 * usePredictionWithdrawal —— 盯提现编排引入的时序与**否定断言**（钱走错地方比任何肯定断言都贵）。
 *
 * seam = 注入式 `PolymarketWalletSession`（**与 Enable Trading 同一个**，prior art =
 * `usePredictionEnableTrading.integration.test.ts` 的 5 条）。签名 + relayer 执行无法在确定性层
 * 跑真 SDK，故 session 注入 fake；`POST /withdraw` 由 `fetch` mock 拦。
 *
 * 🔴 三条否定断言是本文件的重点：
 * - 用户拒签 → **没有**发起第二次地址申请；
 * - 失败重试 → **重新**申请地址（绝不复用上一次的——用户很可能正是改了目的地才重试的）；
 * - 提交的转账目标恒为**本次刚申请来的**地址。
 */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import { PolymarketWallet } from "../../../domain/entities/PolymarketWallet";
import { PredictionAccount } from "../../../domain/entities/PredictionAccount";
import type { WithdrawalDestination } from "../../../domain/entities/WithdrawalAddress";
import type {
  PolymarketWalletSession,
  WithdrawalRequest,
} from "../../../infrastructure/secure-client/polymarketWalletSession";
import { withdrawalTrackerStore } from "../../stores/withdrawalTracker";
import { usePredictionWithdrawal } from "./usePredictionWithdrawal";

const ACCOUNT_ADDRESS = asAddress("0x7f25d6b5842b495d2955e62e088bcfb560b36d04");
const RECIPIENT = asAddress("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045");
/** bridge 每次申请返回的地址——**每次不同**，重试是否重新申请全靠它辨。 */
const bridgeAddress = (n: number) => `0x${String(n).repeat(40)}`;

const OWNER = asAddress("0x1111111111111111111111111111111111111111");
const ACCOUNT = new PredictionAccount({
  wallet: new PolymarketWallet({
    address: ACCOUNT_ADDRESS,
    kind: "deposit-wallet-beacon",
    owner: OWNER,
  }),
  deployed: true,
  pusdUnits: "10000000",
});

const DESTINATION: WithdrawalDestination = {
  chainId: "137",
  tokenAddress: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
  recipient: RECIPIENT,
};

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  };
}

/** `POST /withdraw` 的调用记录（body 逐字保留——目的地必须与屏幕上一致）。 */
let withdrawCalls: Record<string, unknown>[] = [];
let addressSeq = 0;
/** `GET /status/{提现地址}` 返回的腿——**提现侧 `/status` 可信**，完成判据就是它。 */
let statusLegs: Record<string, unknown>[] = [];

beforeEach(() => {
  withdrawCalls = [];
  addressSeq = 0;
  statusLegs = [{ status: "COMPLETED", createdTimeMs: 1_700_000_000_000, txHash: "0xleg" }];
  withdrawalTrackerStore.setState({ records: {} });
  vi.stubGlobal(
    "fetch",
    // ⚠️ ky 传的是一个 **`Request` 对象**（不是 url + init）——`String(input)` 会得到
    // `"[object Request]"`，body 也不在 `init` 里。踩过一次，故在此写明。
    vi.fn(async (input: RequestInfo | URL) => {
      const request = input as Request;
      const url = typeof request.url === "string" ? request.url : String(input);
      if (url.includes("bridge.polymarket.com/status/")) {
        return new Response(JSON.stringify({ transactions: statusLegs }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (!url.includes("bridge.polymarket.com/withdraw")) {
        throw new Error(`Unexpected fetch in test: ${url}`);
      }
      withdrawCalls.push(JSON.parse(await request.clone().text()) as Record<string, unknown>);
      addressSeq += 1;
      return new Response(JSON.stringify({ address: { evm: bridgeAddress(addressSeq) } }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 一个转账成功的 fake session；记录它收到的每一次 withdraw 请求。 */
function fakeSession(overrides: Partial<PolymarketWalletSession> = {}) {
  const requests: WithdrawalRequest[] = [];
  const session: PolymarketWalletSession = {
    runStep: () => Promise.resolve(),
    withdraw: (request) => {
      requests.push(request);
      request.onSubmitted?.("0xtx-submitted");
      return Promise.resolve({ txHash: "0xtx-settled" });
    },
    ...overrides,
  };
  return { session, requests };
}

const submitInput = { amountPusd: new BigNumber("2"), destination: DESTINATION, symbol: "USDC" };

describe("usePredictionWithdrawal", () => {
  it("成功链路：申请地址 → 转账到**刚申请来的**地址 → 出在途记录（含 txHash）", async () => {
    const { session, requests } = fakeSession();
    const { result } = renderHook(
      () => usePredictionWithdrawal({ account: ACCOUNT, createSession: () => session }),
      { wrapper: makeWrapper() },
    );

    expect(result.current.phase).toBe("idle");

    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.submit(submitInput);
    });

    expect(ok).toBe(true);
    // 申请 body 与屏幕上的目的地逐字一致（钱去哪，这一行说了算）。
    expect(withdrawCalls).toEqual([
      {
        address: ACCOUNT_ADDRESS,
        toChainId: "137",
        toTokenAddress: DESTINATION.tokenAddress,
        recipientAddr: RECIPIENT,
      },
    ]);
    // 🔴 转账目标 = **本次**申请来的地址，不是收款地址、不是账户地址。
    expect(requests).toHaveLength(1);
    expect(requests[0]?.recipient).toBe(bridgeAddress(1));
    // 金额换算：2 pUSD = 2_000_000 基础单位（6 位定点）。
    expect(requests[0]?.amountBaseUnits).toBe(2_000_000n);

    // 🔴 完成判据 = 桥的 `/status`（**提现侧它可信**——终点就是用户填的目的地）。
    await waitFor(() => expect(result.current.phase).toBe("completed"));
    expect(result.current.record?.txHash).toBe("0xtx-settled");
    expect(result.current.record?.amountPusd).toBe("2");
    // 追踪凭据落进了记录（`/status` 的查询主体）——它**不是**下次可复用的转账目标。
    expect(result.current.record?.address).toBe(bridgeAddress(1));
  });

  it("四阶段推进：签名中 → 上链中（拿到 txHash）→ 跨链中（回执）→ 已完成（/status）", async () => {
    let releaseReceipt = (): void => {};
    const receipt = new Promise<void>((resolve) => {
      releaseReceipt = resolve;
    });
    let releaseSignature = (): void => {};
    const signature = new Promise<void>((resolve) => {
      releaseSignature = resolve;
    });

    const { session } = fakeSession({
      withdraw: async (request) => {
        await signature;
        request.onSubmitted?.("0xtx-submitted");
        await receipt;
        return { txHash: "0xtx-settled" };
      },
    });
    const { result } = renderHook(
      () => usePredictionWithdrawal({ account: ACCOUNT, createSession: () => session }),
      { wrapper: makeWrapper() },
    );

    let pending: Promise<boolean> | undefined;
    act(() => {
      pending = result.current.submit(submitInput);
    });

    // 记录先立 ⇒ 用户在钱包弹窗前关掉 modal 再打开，仍看得见「签名中」。
    await waitFor(() => expect(result.current.phase).toBe("signing"));

    await act(async () => {
      releaseSignature();
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.phase).toBe("submitting"));
    expect(result.current.record?.txHash).toBe("0xtx-submitted");

    // 🔴 桥还没走完时先给一条非终态腿：**回执到了不是完成**——钱离开了账户，但还没到目的地。
    statusLegs = [{ status: "PROCESSING", createdTimeMs: 1_700_000_000_000, txHash: "0xleg" }];
    await act(async () => {
      releaseReceipt();
      await pending;
    });
    await waitFor(() => expect(result.current.phase).toBe("bridging"));
    // （腿全 COMPLETED → `completed` 那一跳由上面「成功链路」那条覆盖，此处不重复。）
  });

  it("🔴 用户拒签 → failed + 可辨的错误，且**没有**发起第二次地址申请", async () => {
    const { session } = fakeSession({
      withdraw: () => Promise.reject(new Error("User rejected the request.")),
    });
    const { result } = renderHook(
      () => usePredictionWithdrawal({ account: ACCOUNT, createSession: () => session }),
      { wrapper: makeWrapper() },
    );

    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.submit(submitInput);
    });

    expect(ok).toBe(false);
    expect(result.current.phase).toBe("failed");
    expect(result.current.error?.message).toMatch(/rejected/i);
    // 一次提交 = 一次申请。拒签不该触发任何补偿性重试。
    expect(withdrawCalls).toHaveLength(1);
    // 🔴 钱没动 ⇒ 屏幕上不该残留任何看起来能用的东西（那个地址已经作废了）。
    expect(result.current.record).toBeUndefined();
  });

  it("🔴 失败后重试 = **重新申请地址**（绝不复用上一次的）", async () => {
    let failNext = true;
    const { session, requests } = fakeSession({
      withdraw: (request) => {
        if (failNext) {
          failNext = false;
          return Promise.reject(new Error("relayer down"));
        }
        requests.push(request);
        return Promise.resolve({ txHash: "0xtx-settled" });
      },
    });
    const { result } = renderHook(
      () => usePredictionWithdrawal({ account: ACCOUNT, createSession: () => session }),
      { wrapper: makeWrapper() },
    );

    await act(async () => {
      await result.current.submit(submitInput);
    });
    expect(result.current.phase).toBe("failed");

    await act(async () => {
      await result.current.submit(submitInput);
    });

    expect(withdrawCalls).toHaveLength(2);
    // 第二次转账用的是**第二个**地址——复用第一个就是「改了目的地钱按旧地址走」那个 bug 的形状。
    expect(requests.at(-1)?.recipient).toBe(bridgeAddress(2));
    await waitFor(() => expect(result.current.phase).toBe("completed"));
  });

  it("🔴 在途记录持久化：卸载重挂后进度仍在（关窗重开不丢一笔不可逆的资金移动）", async () => {
    const { session } = fakeSession();
    const wrapper = makeWrapper();
    const first = renderHook(
      () => usePredictionWithdrawal({ account: ACCOUNT, createSession: () => session }),
      { wrapper },
    );

    await act(async () => {
      await first.result.current.submit(submitInput);
    });
    await waitFor(() => expect(first.result.current.phase).toBe("completed"));

    first.unmount();

    const second = renderHook(
      () => usePredictionWithdrawal({ account: ACCOUNT, createSession: () => session }),
      { wrapper: makeWrapper() },
    );
    // 重挂时 `/status` 还没回来 ⇒ 先渲 `bridging`（记录在、进度不丢），再沉降到 `completed`。
    // **重点是它不回到 `idle`**——一笔不可逆的资金移动绝不能因为关了个窗就失联。
    expect(second.result.current.phase).not.toBe("idle");
    await waitFor(() => expect(second.result.current.phase).toBe("completed"));
    expect(second.result.current.record?.txHash).toBe("0xtx-settled");

    // dismiss 之后不复活。
    act(() => {
      second.result.current.dismiss();
    });
    expect(second.result.current.phase).toBe("idle");
    expect(second.result.current.record).toBeUndefined();
  });

  it("提交中再点一次直接被拒（一次手滑的双击不该变成两笔提现）", async () => {
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { session } = fakeSession({
      withdraw: async () => {
        await gate;
        return { txHash: "0xtx-settled" };
      },
    });
    const { result } = renderHook(
      () => usePredictionWithdrawal({ account: ACCOUNT, createSession: () => session }),
      { wrapper: makeWrapper() },
    );

    let first: Promise<boolean> | undefined;
    act(() => {
      first = result.current.submit(submitInput);
    });
    await waitFor(() => expect(result.current.isSubmitting).toBe(true));

    let second: boolean | undefined;
    await act(async () => {
      second = await result.current.submit(submitInput);
    });
    expect(second).toBe(false);

    await act(async () => {
      release();
      await first;
    });
    expect(withdrawCalls).toHaveLength(1);
  });
});
