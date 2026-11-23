import { UserRejectedRequestError, type Hex } from "viem";
import { describe, expect, it, vi } from "vitest";

import type { SessionWallet } from "@sigla/account";
import { classifyWalletError } from "@sigla/account/server";
import { ChainSwitchError } from "@sigla/account/testing";
import { NetworkConfig, type SigningWallet } from "@sigla/shared-kernel";

import { classifyFundingError } from "../../application/fundingError";
import type { FundingRoute } from "../../domain/FundingRoute";
import {
  InvalidWithdrawAmountError,
  withdrawSubmissionDisposition,
  WithdrawWriteError,
} from "../../domain/withdraw/WithdrawError";
import { createFundsExchange } from "../FundsExchangeClient";
import {
  executeWithdraw as executeWithdrawWithRoute,
  type ExecuteWithdrawParams,
  type WithdrawExchange,
  type WithdrawNativeBatch,
  type WithdrawProgress,
} from "./WithdrawExecutor";

// shared-kernel 不再导出网络单例（ADR-0323 §3）：测试自持实例，缺省网同旧单例（mainnet）。
const networkConfig = new NetworkConfig(null);

const DEST = "0x1111111111111111111111111111111111111111" as const;

/** 干跑 / 回放共用的假 typed data（digest 一致即可，不走真实 HL schema）。 */
function fakeTypedData(primaryType: string, message: Record<string, unknown>) {
  return {
    domain: {
      name: "HyperliquidSignTransaction",
      version: "1",
      chainId: 421614,
      verifyingContract: "0x0000000000000000000000000000000000000000" as const,
    },
    types: {
      [primaryType]: Object.keys(message).map((name) => ({
        name,
        type: typeof message[name] === "boolean" ? "bool" : "string",
      })),
    },
    primaryType,
    message,
  };
}

const TRANSFER_TD = fakeTypedData("HyperliquidTransaction:UsdClassTransfer", {
  hyperliquidChain: "Testnet",
  amount: "70.5",
  toPerp: true,
  nonce: "1",
});
const WITHDRAW_TD = fakeTypedData("HyperliquidTransaction:Withdraw", {
  hyperliquidChain: "Testnet",
  destination: DEST,
  amount: "120.5",
  time: "2",
});
const SEND_TO_EVM_TD = fakeTypedData("HyperliquidTransaction:SendToEvmWithData", {
  hyperliquidChain: "Testnet",
  amount: "120.5",
  destinationRecipient: DEST,
});

function makeNativeBatch(overrides?: {
  readonly signTypedDataBatch?: WithdrawNativeBatch["signTypedDataBatch"];
  readonly failTransferSubmit?: boolean;
}): {
  readonly nativeBatch: WithdrawNativeBatch;
  readonly signTypedDataBatch: ReturnType<typeof vi.fn>;
  readonly submitted: string[];
} {
  const submitted: string[] = [];
  const signTypedDataBatch =
    overrides?.signTypedDataBatch ??
    vi.fn(async (batch: Parameters<WithdrawNativeBatch["signTypedDataBatch"]>[0]) =>
      batch.map((_, index) => `0x${"ab".repeat(64)}${(27 + index).toString(16)}` as Hex),
    );
  const exchangeFactory = ({ wallet }: { wallet: SigningWallet; nonceManager: () => number }) => {
    const exchange: WithdrawExchange = {
      async usdClassTransfer() {
        await wallet.signTypedData(TRANSFER_TD);
        if (overrides?.failTransferSubmit && submitted.length === 0) {
          // 仅在回放提交时失败：干跑在 signTypedData 处已被 CaptureComplete 截停，到不了这里。
          throw new TypeError("Network request failed");
        }
        submitted.push("transfer");
        return { status: "ok" };
      },
      async withdraw3() {
        await wallet.signTypedData(WITHDRAW_TD);
        submitted.push("withdraw3");
        return { status: "ok" };
      },
      async sendToEvmWithData() {
        await wallet.signTypedData(SEND_TO_EVM_TD);
        submitted.push("sendToEvm");
        return { status: "ok" };
      },
    };
    return exchange;
  };
  let nonce = 1_700_000_000_000;
  return {
    submitted,
    signTypedDataBatch: signTypedDataBatch as ReturnType<typeof vi.fn>,
    nativeBatch: {
      address: DEST,
      network: networkConfig,
      signTypedDataBatch,
      nextNonce: () => {
        nonce += 1;
        return nonce;
      },
      exchangeFactory,
    },
  };
}

const LEGACY_ROUTE = {
  id: "legacy-bridge",
  withdraw: { kind: "legacy-withdraw3", feeUsdc: "1" },
} as FundingRoute;
const CCTP_ROUTE = {
  id: "cctp",
  balance: { decimals: 6 },
  withdraw: {
    kind: "cctp",
    destinationDomain: 3,
    gasLimit: 200000,
    data: "0x",
    feeSource: { decimals: 6 },
  },
} as FundingRoute;

function executeWithdraw(
  params: Omit<ExecuteWithdrawParams, "route" | "cctpFeeUsdc"> & { route?: FundingRoute },
) {
  const route = params.route ?? LEGACY_ROUTE;
  return executeWithdrawWithRoute({
    cctpFeeUsdc: route.id === "cctp" ? "0.2" : null,
    ...params,
    route,
  });
}

function makeExchange() {
  const withdraw3 = vi.fn(async () => ({ status: "ok" }));
  const sendToEvmWithData = vi.fn(async () => ({ status: "ok" }));
  const usdClassTransfer = vi.fn(async () => ({ status: "ok" }));
  const exchange: WithdrawExchange = { withdraw3, sendToEvmWithData, usdClassTransfer };
  return { exchange, withdraw3, sendToEvmWithData, usdClassTransfer };
}

describe("executeWithdraw — CCTP", () => {
  it("unified 从 spot 走 sendToEvmWithData domain=3 且 data=0x 自动 forwarding", async () => {
    const { exchange, withdraw3, sendToEvmWithData } = makeExchange();
    await executeWithdraw({
      exchange,
      route: CCTP_ROUTE,
      destination: DEST,
      amountUsdc: "10",
      balances: { perpWithdrawable: "0", maxWithdrawableUsdc: "20" },
      isUnified: true,
    });

    expect(withdraw3).not.toHaveBeenCalled();
    expect(sendToEvmWithData).toHaveBeenCalledWith({
      token: "USDC",
      amount: "10",
      sourceDex: "spot",
      destinationRecipient: DEST,
      addressEncoding: "hex",
      destinationChainId: 3,
      gasLimit: 200000,
      data: "0x",
    });
  });
});

describe("executeWithdraw — 分离账户（isUnified=false）", () => {
  it("金额 ≤ perp withdrawable：单签直提，不划转", async () => {
    const { exchange, withdraw3, usdClassTransfer } = makeExchange();
    const progress: WithdrawProgress[] = [];

    const res = await executeWithdraw({
      exchange,
      destination: DEST,
      amountUsdc: "10",
      balances: { perpWithdrawable: "50", maxWithdrawableUsdc: "150" },
      isUnified: false,
      onProgress: (event) => progress.push(event),
    });

    expect(res).toEqual({ amountUsdc: "10", spotToPerpUsdc: null });
    expect(usdClassTransfer).not.toHaveBeenCalled();
    expect(withdraw3).toHaveBeenCalledWith({ destination: DEST, amount: "10" });
    expect(progress).toEqual([{ phase: "withdraw", step: 1, total: 1 }]);
  });

  it("金额超出 perp withdrawable：先 spot→perp 划转缺口再提", async () => {
    const { exchange, withdraw3, usdClassTransfer } = makeExchange();
    const progress: WithdrawProgress[] = [];

    const res = await executeWithdraw({
      exchange,
      destination: DEST,
      amountUsdc: "120.5",
      balances: { perpWithdrawable: "50", maxWithdrawableUsdc: "150" },
      isUnified: false,
      onProgress: (event) => progress.push(event),
    });

    expect(res).toEqual({ amountUsdc: "120.5", spotToPerpUsdc: "70.5" });
    expect(usdClassTransfer).toHaveBeenCalledWith({ amount: "70.5", toPerp: true });
    expect(withdraw3).toHaveBeenCalledWith({ destination: DEST, amount: "120.5" });
    // 划转先于提现
    expect(usdClassTransfer.mock.invocationCallOrder[0]).toBeLessThan(
      withdraw3.mock.invocationCallOrder[0]!,
    );
    expect(progress).toEqual([
      { phase: "transfer", step: 1, total: 2 },
      { phase: "withdraw", step: 2, total: 2 },
    ]);
  });

  it("perp 为 0 全靠 spot：划转全额", async () => {
    const { exchange, usdClassTransfer } = makeExchange();
    await executeWithdraw({
      exchange,
      destination: DEST,
      amountUsdc: "30",
      balances: { perpWithdrawable: "0", maxWithdrawableUsdc: "100" },
      isUnified: false,
    });
    expect(usdClassTransfer).toHaveBeenCalledWith({ amount: "30", toPerp: true });
  });

  it("spot 未取到（null）回退纯 perp 口径", async () => {
    const { exchange, withdraw3 } = makeExchange();
    await expect(
      executeWithdraw({
        exchange,
        destination: DEST,
        amountUsdc: "60",
        balances: { perpWithdrawable: "50", maxWithdrawableUsdc: "50" },
        isUnified: false,
      }),
    ).rejects.toBeInstanceOf(InvalidWithdrawAmountError);
    expect(withdraw3).not.toHaveBeenCalled();
  });

  it("超过可提总额：抛 exceeds-max，不发任何 action", async () => {
    const { exchange, withdraw3, usdClassTransfer } = makeExchange();
    await expect(
      executeWithdraw({
        exchange,
        destination: DEST,
        amountUsdc: "151",
        balances: {
          perpWithdrawable: "50",
          maxWithdrawableUsdc: "150",
        },
        isUnified: false,
      }),
    ).rejects.toBeInstanceOf(InvalidWithdrawAmountError);
    expect(withdraw3).not.toHaveBeenCalled();
    expect(usdClassTransfer).not.toHaveBeenCalled();
  });

  it("金额小于 2 × 固定费：抛 below-fee，不发任何 action", async () => {
    const { exchange, withdraw3 } = makeExchange();
    await expect(
      executeWithdraw({
        exchange,
        destination: DEST,
        amountUsdc: "1.999999",
        balances: { perpWithdrawable: "50", maxWithdrawableUsdc: "50" },
        isUnified: false,
      }),
    ).rejects.toBeInstanceOf(InvalidWithdrawAmountError);
    expect(withdraw3).not.toHaveBeenCalled();
  });

  it("金额等于 2 × 固定费：允许提交 withdraw3", async () => {
    const { exchange, withdraw3 } = makeExchange();

    await executeWithdraw({
      exchange,
      destination: DEST,
      amountUsdc: "2",
      balances: { perpWithdrawable: "50", maxWithdrawableUsdc: "50" },
      isUnified: false,
    });

    expect(withdraw3).toHaveBeenCalledWith({ destination: DEST, amount: "2" });
  });
});

describe("executeWithdraw — 统一账户（isUnified=true）", () => {
  it("跳过 usdClassTransfer，直接 withdraw3（HL 在 unified 下禁用划转）", async () => {
    const { exchange, withdraw3, usdClassTransfer } = makeExchange();
    const progress: WithdrawProgress[] = [];

    // perp withdrawable=0、余额全在 spot——分离账户会触发划转，unified 必须跳过。
    const res = await executeWithdraw({
      exchange,
      destination: DEST,
      amountUsdc: "30",
      balances: { perpWithdrawable: "0", maxWithdrawableUsdc: "100" },
      isUnified: true,
      onProgress: (event) => progress.push(event),
    });

    expect(res).toEqual({ amountUsdc: "30", spotToPerpUsdc: null });
    expect(usdClassTransfer).not.toHaveBeenCalled();
    expect(withdraw3).toHaveBeenCalledWith({ destination: DEST, amount: "30" });
    expect(progress).toEqual([{ phase: "withdraw", step: 1, total: 1 }]);
  });

  it("上限按 spot 口径校验：超过 spot 抛 exceeds-max（不计 perp withdrawable）", async () => {
    const { exchange, withdraw3, usdClassTransfer } = makeExchange();
    // spot=100，提 120：分离账户口径(perp50+spot100=150)会放行，unified 必须按 spot=100 拒。
    await expect(
      executeWithdraw({
        exchange,
        destination: DEST,
        amountUsdc: "120",
        balances: { perpWithdrawable: "50", maxWithdrawableUsdc: "100" },
        isUnified: true,
      }),
    ).rejects.toBeInstanceOf(InvalidWithdrawAmountError);
    expect(withdraw3).not.toHaveBeenCalled();
    expect(usdClassTransfer).not.toHaveBeenCalled();
  });

  it("使用 spot total-hold 的同一 safe maximum，高 1 个协议单位时签名前拒绝", async () => {
    const { exchange, withdraw3, usdClassTransfer } = makeExchange();

    await expect(
      executeWithdraw({
        exchange,
        destination: DEST,
        amountUsdc: "363.821552",
        balances: {
          perpWithdrawable: "999",
          maxWithdrawableUsdc: "363.82155119",
        },
        isUnified: true,
      }),
    ).rejects.toBeInstanceOf(InvalidWithdrawAmountError);
    expect(withdraw3).not.toHaveBeenCalled();
    expect(usdClassTransfer).not.toHaveBeenCalled();
  });
});

describe("createFundsExchange — 钱包切链边界", () => {
  // 现役托管形态都不切链（needsChainSwitch 恒 false），这里钉的是「签名器侧抛出的 ChainSwitchError
  // 经 SDK 包装后，classifyWalletError 仍能沿 cause 链认出 chainSwitchFailed」这一包装边界。
  it("签名器切链失败经 SDK 包装后仍归类为 chainSwitchFailed", async () => {
    const wallet: SessionWallet = {
      address: DEST,
      custody: "local",
      label: "Test Wallet",
      getEthereumProvider: async () => ({
        request: async ({ method }) => {
          if (method === "eth_signTypedData_v4") {
            throw new ChainSwitchError(1, { cause: new Error("provider unavailable") });
          }
          return null;
        },
      }),
      switchChain: () => Promise.resolve(),
    };
    const exchange = createFundsExchange(networkConfig, wallet);

    await expect(exchange.withdraw3({ destination: DEST, amount: "5" })).rejects.toSatisfy(
      (error: unknown) => classifyWalletError(error) === "chainSwitchFailed",
    );
  });
});

// SIGLA-504：壳必须能区分「确定没提交」与「结果未知」，且不许靠异常文本猜——
// 落地口径由执行器按**发生位置**标注（wire 调用之前 vs 之内），壳只读 kind。
describe("executeWithdraw — 写失败的落地口径标注", () => {
  it("签名前的金额校验失败标 preDispatch（确定没发出去）", async () => {
    const { exchange, withdraw3 } = makeExchange();
    const failure = await executeWithdraw({
      exchange,
      destination: DEST,
      amountUsdc: "999",
      balances: { perpWithdrawable: "0", maxWithdrawableUsdc: "10" },
      isUnified: true,
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(InvalidWithdrawAmountError);
    expect(withdrawSubmissionDisposition(failure)).toBe("notSubmitted");
    expect(withdraw3).not.toHaveBeenCalled();
  });

  it("用户在钱包拒签标 preDispatch —— 签名发生在 POST 之前，确定没落到 HL", async () => {
    const { exchange, withdraw3 } = makeExchange();
    withdraw3.mockRejectedValueOnce(
      Object.assign(new Error("User rejected the request"), { code: 4001 }),
    );
    const failure = (await executeWithdraw({
      exchange,
      destination: DEST,
      amountUsdc: "10",
      balances: { perpWithdrawable: "20", maxWithdrawableUsdc: "20" },
      isUnified: true,
    }).catch((error: unknown) => error)) as WithdrawWriteError;

    expect(failure).toBeInstanceOf(WithdrawWriteError);
    expect(failure.kind).toBe("preDispatch");
    expect(withdrawSubmissionDisposition(failure)).toBe("notSubmitted");
  });

  it("HL 回了结构化拒绝包标 rejected（确定没成交）", async () => {
    const { exchange, withdraw3 } = makeExchange();
    withdraw3.mockRejectedValueOnce(
      Object.assign(new Error("Insufficient balance"), {
        response: { status: "err", response: "Insufficient balance for withdrawal" },
      }),
    );
    const failure = (await executeWithdraw({
      exchange,
      destination: DEST,
      amountUsdc: "10",
      balances: { perpWithdrawable: "20", maxWithdrawableUsdc: "20" },
      isUnified: true,
    }).catch((error: unknown) => error)) as WithdrawWriteError;

    expect(failure.kind).toBe("rejected");
    expect(withdrawSubmissionDisposition(failure)).toBe("notSubmitted");
  });

  it("传输层在途失败标 ambiguous —— 请求可能已经落到 HL", async () => {
    const { exchange, withdraw3 } = makeExchange();
    withdraw3.mockRejectedValueOnce(new TypeError("Network request failed"));
    const failure = (await executeWithdraw({
      exchange,
      destination: DEST,
      amountUsdc: "10",
      balances: { perpWithdrawable: "20", maxWithdrawableUsdc: "20" },
      isUnified: true,
    }).catch((error: unknown) => error)) as WithdrawWriteError;

    expect(failure.kind).toBe("ambiguous");
    expect(withdrawSubmissionDisposition(failure)).toBe("unknown");
    // 原始 provider 错误保留在 cause，壳的技术详情投影（SIGLA-501）仍能读到。
    expect(failure.cause).toBeInstanceOf(TypeError);
  });

  it("分离账户第一腿划转在途失败同样是 ambiguous（钱可能已经从 spot 挪走）", async () => {
    const { exchange, usdClassTransfer, withdraw3 } = makeExchange();
    usdClassTransfer.mockRejectedValueOnce(new TypeError("Network request failed"));
    const failure = (await executeWithdraw({
      exchange,
      destination: DEST,
      amountUsdc: "10",
      balances: { perpWithdrawable: "4", maxWithdrawableUsdc: "20" },
      isUnified: false,
    }).catch((error: unknown) => error)) as WithdrawWriteError;

    expect(failure.kind).toBe("ambiguous");
    expect(withdraw3).not.toHaveBeenCalled();
  });
});

// Code review 收下的两类真缺口：①「签名之前就失败」不止用户拒签一种，链切换 / SDK 参数校验 /
// 签名本身失败同样确定没发出去，落到 ambiguous 会把可恢复的错误变成不给重试的死胡同；
// ② 分离账户第一腿划转已经落地时，第二腿失败不能读成「什么都没发生」。
describe("executeWithdraw — 签名之前失败的落地口径", () => {
  it.each([
    ["链切换失败", Object.assign(new Error("switch failed"), { name: "ChainSwitchError" })],
    ["SDK 参数校验失败", Object.assign(new Error("bad params"), { name: "ValidationError" })],
    ["钱包签名失败", Object.assign(new Error("no signer"), { name: "AbstractWalletError" })],
    [
      "provider 回了非 hex 签名",
      Object.assign(new Error("non-hex"), { name: "NonHexSignatureError" }),
    ],
  ])("%s 标 preDispatch，用户可以直接重试", async (_label, cause) => {
    const { exchange, withdraw3 } = makeExchange();
    withdraw3.mockRejectedValueOnce(cause);
    const failure = (await executeWithdraw({
      exchange,
      destination: DEST,
      amountUsdc: "10",
      balances: { perpWithdrawable: "20", maxWithdrawableUsdc: "20" },
      isUnified: true,
    }).catch((error: unknown) => error)) as WithdrawWriteError;

    expect(failure.kind).toBe("preDispatch");
    expect(withdrawSubmissionDisposition(failure)).toBe("notSubmitted");
  });

  it("HL 用 429 拒收（非 2xx，带原生 Response）= 确定没处理，可以安全重试", async () => {
    const { exchange, withdraw3 } = makeExchange();
    withdraw3.mockRejectedValueOnce(
      Object.assign(new Error("rate limited"), {
        name: "HttpRequestError",
        response: new Response(null, { status: 429 }),
      }),
    );
    const failure = (await executeWithdraw({
      exchange,
      destination: DEST,
      amountUsdc: "10",
      balances: { perpWithdrawable: "20", maxWithdrawableUsdc: "20" },
      isUnified: true,
    }).catch((error: unknown) => error)) as WithdrawWriteError;

    expect(failure.kind).toBe("rejected");
  });

  it("route 与 fee 组合非法在任何 wire 调用之前拦下，也是 preDispatch", async () => {
    const { exchange, withdraw3 } = makeExchange();
    const failure = (await executeWithdrawWithRoute({
      exchange,
      route: LEGACY_ROUTE,
      cctpFeeUsdc: "0.2",
      destination: DEST,
      amountUsdc: "10",
      balances: { perpWithdrawable: "20", maxWithdrawableUsdc: "20" },
      isUnified: true,
    }).catch((error: unknown) => error)) as WithdrawWriteError;

    expect(failure).toBeInstanceOf(WithdrawWriteError);
    expect(failure.kind).toBe("preDispatch");
    expect(withdrawSubmissionDisposition(failure)).toBe("notSubmitted");
    expect(withdraw3).not.toHaveBeenCalled();
  });

  // 只认 HL 回包自己的形状（`{status:"err"…}`）：任意包装器挂个 `response` 对象就被读成
  // 「HL 明确拒绝了」= 谎报可安全重试，这是唯一绝不能猜的那一档。
  it("包装器挂的无关 response 对象不算 HL 答复，仍是 ambiguous", async () => {
    const { exchange, withdraw3 } = makeExchange();
    withdraw3.mockRejectedValueOnce(
      Object.assign(new Error("proxy blew up"), { response: { headers: {}, body: null } }),
    );
    const failure = (await executeWithdraw({
      exchange,
      destination: DEST,
      amountUsdc: "10",
      balances: { perpWithdrawable: "20", maxWithdrawableUsdc: "20" },
      isUnified: true,
    }).catch((error: unknown) => error)) as WithdrawWriteError;

    expect(failure.kind).toBe("ambiguous");
  });
});

describe("executeWithdraw — 已落地的第一腿不能被读成「什么都没发生」", () => {
  it("划转成功后 withdraw3 被拒：错误带上已落地的划转额", async () => {
    const { exchange, usdClassTransfer, withdraw3 } = makeExchange();
    withdraw3.mockRejectedValueOnce(
      Object.assign(new Error("Insufficient balance"), {
        response: { status: "err", response: "Insufficient balance" },
      }),
    );
    const failure = (await executeWithdraw({
      exchange,
      destination: DEST,
      amountUsdc: "10",
      balances: { perpWithdrawable: "4", maxWithdrawableUsdc: "20" },
      isUnified: false,
    }).catch((error: unknown) => error)) as WithdrawWriteError;

    expect(usdClassTransfer).toHaveBeenCalledOnce();
    expect(failure.kind).toBe("rejected");
    // 账户状态已被改动：壳据此在重试前必须重读余额，不能拿旧 withdrawable 再算一次缺口。
    expect(failure.settledSpotToPerpUsdc).toBe("6");
  });

  it("没有任何一腿落地时该字段为 null", async () => {
    const { exchange, withdraw3 } = makeExchange();
    withdraw3.mockRejectedValueOnce(new TypeError("Network request failed"));
    const failure = (await executeWithdraw({
      exchange,
      destination: DEST,
      amountUsdc: "10",
      balances: { perpWithdrawable: "20", maxWithdrawableUsdc: "20" },
      isUnified: true,
    }).catch((error: unknown) => error)) as WithdrawWriteError;

    expect(failure.settledSpotToPerpUsdc).toBeNull();
  });
});

// SIGLA-1508 / ADR-0178：本地钱包分离账户补足 = 一面批签（signTypedDataBatch → 金库一次 confirmAndSign）。
describe("executeWithdraw — 本地钱包原子批签（nativeBatch）", () => {
  it("spot 需补足时只调一次 signTypedDataBatch，批 = [UsdClassTransfer, Withdraw]", async () => {
    const { exchange, usdClassTransfer, withdraw3 } = makeExchange();
    const { nativeBatch, signTypedDataBatch, submitted } = makeNativeBatch();
    const progress: WithdrawProgress[] = [];

    const res = await executeWithdraw({
      exchange,
      nativeBatch,
      destination: DEST,
      amountUsdc: "120.5",
      balances: { perpWithdrawable: "50", maxWithdrawableUsdc: "150" },
      isUnified: false,
      onProgress: (event) => progress.push(event),
    });

    expect(res).toEqual({ amountUsdc: "120.5", spotToPerpUsdc: "70.5" });
    expect(signTypedDataBatch).toHaveBeenCalledOnce();
    const batch = signTypedDataBatch.mock.calls[0]?.[0] ?? [];
    expect(batch).toHaveLength(2);
    expect(batch[0]?.primaryType).toBe("HyperliquidTransaction:UsdClassTransfer");
    expect(batch[1]?.primaryType).toBe("HyperliquidTransaction:Withdraw");
    // 逐签路径的 exchange 不得被碰——批路径走 exchangeFactory + 预签名回放。
    expect(usdClassTransfer).not.toHaveBeenCalled();
    expect(withdraw3).not.toHaveBeenCalled();
    expect(submitted).toEqual(["transfer", "withdraw3"]);
    expect(progress).toEqual([
      { phase: "transfer", step: 1, total: 2 },
      { phase: "withdraw", step: 2, total: 2 },
    ]);
  });

  it("CCTP 补足批 = [UsdClassTransfer, SendToEvmWithData]，仍一面签完", async () => {
    const { exchange } = makeExchange();
    const { nativeBatch, signTypedDataBatch, submitted } = makeNativeBatch();

    await executeWithdraw({
      exchange,
      nativeBatch,
      route: CCTP_ROUTE,
      destination: DEST,
      amountUsdc: "120.5",
      balances: { perpWithdrawable: "50", maxWithdrawableUsdc: "150" },
      isUnified: false,
    });

    expect(signTypedDataBatch).toHaveBeenCalledOnce();
    const batch = signTypedDataBatch.mock.calls[0]?.[0] ?? [];
    expect(batch[0]?.primaryType).toBe("HyperliquidTransaction:UsdClassTransfer");
    expect(batch[1]?.primaryType).toBe("HyperliquidTransaction:SendToEvmWithData");
    expect(submitted).toEqual(["transfer", "sendToEvm"]);
  });

  it("第一腿广播失败即停，不发第二腿；补足金额确认前定死", async () => {
    const { exchange } = makeExchange();
    const { nativeBatch, signTypedDataBatch, submitted } = makeNativeBatch({
      failTransferSubmit: true,
    });

    const failure = (await executeWithdraw({
      exchange,
      nativeBatch,
      destination: DEST,
      amountUsdc: "120.5",
      balances: { perpWithdrawable: "50", maxWithdrawableUsdc: "150" },
      isUnified: false,
    }).catch((error: unknown) => error)) as WithdrawWriteError;

    expect(signTypedDataBatch).toHaveBeenCalledOnce();
    expect(submitted).toEqual([]);
    expect(failure).toBeInstanceOf(WithdrawWriteError);
    expect(failure.kind).toBe("ambiguous");
    expect(failure.settledSpotToPerpUsdc).toBeNull();
  });

  // SIGLA-2100：第一次广播之前的失败确定没提交——必须 preDispatch，否则已记的提现 nonce 让 Flow 误进 confirming。
  it("原生签名窗取消（4001）⇒ preDispatch / notSubmitted，未广播任何 action，4001 留在 cause 链", async () => {
    const { exchange, usdClassTransfer, withdraw3 } = makeExchange();
    const { nativeBatch, signTypedDataBatch, submitted } = makeNativeBatch({
      signTypedDataBatch: vi.fn(async () => {
        throw new UserRejectedRequestError(new Error("User cancelled the native sign sheet"));
      }),
    });

    const failure = (await executeWithdraw({
      exchange,
      nativeBatch,
      destination: DEST,
      amountUsdc: "120.5",
      balances: { perpWithdrawable: "50", maxWithdrawableUsdc: "150" },
      isUnified: false,
    }).catch((error: unknown) => error)) as WithdrawWriteError;

    expect(signTypedDataBatch).toHaveBeenCalledOnce();
    expect(failure).toBeInstanceOf(WithdrawWriteError);
    expect(failure.kind).toBe("preDispatch");
    expect(failure.settledSpotToPerpUsdc).toBeNull();
    expect(withdrawSubmissionDisposition(failure)).toBe("notSubmitted");
    expect(classifyFundingError(failure)).toBe("userRejected");
    expect(submitted).toEqual([]);
    expect(usdClassTransfer).not.toHaveBeenCalled();
    expect(withdraw3).not.toHaveBeenCalled();
  });

  it("批签非取消类失败（设备安全门 / 签名数不符）同样 preDispatch", async () => {
    const cases: WithdrawNativeBatch["signTypedDataBatch"][] = [
      vi.fn(async () => {
        throw new Error("vault: biometric gate failed");
      }),
      vi.fn(async () => [`0x${"ab".repeat(65)}` as Hex]),
    ];
    for (const sign of cases) {
      const { exchange } = makeExchange();
      const { nativeBatch, submitted } = makeNativeBatch({ signTypedDataBatch: sign });

      const failure = (await executeWithdraw({
        exchange,
        nativeBatch,
        destination: DEST,
        amountUsdc: "120.5",
        balances: { perpWithdrawable: "50", maxWithdrawableUsdc: "150" },
        isUnified: false,
      }).catch((error: unknown) => error)) as WithdrawWriteError;

      expect(failure).toBeInstanceOf(WithdrawWriteError);
      expect(failure.kind).toBe("preDispatch");
      expect(withdrawSubmissionDisposition(failure)).toBe("notSubmitted");
      expect(submitted).toEqual([]);
    }
  });

  it("无需补足时不走批签，仍单步直提", async () => {
    const { exchange, withdraw3, usdClassTransfer } = makeExchange();
    const { nativeBatch, signTypedDataBatch } = makeNativeBatch();

    await executeWithdraw({
      exchange,
      nativeBatch,
      destination: DEST,
      amountUsdc: "10",
      balances: { perpWithdrawable: "50", maxWithdrawableUsdc: "150" },
      isUnified: false,
    });

    expect(signTypedDataBatch).not.toHaveBeenCalled();
    expect(usdClassTransfer).not.toHaveBeenCalled();
    expect(withdraw3).toHaveBeenCalledWith({ destination: DEST, amount: "10" });
  });
});
