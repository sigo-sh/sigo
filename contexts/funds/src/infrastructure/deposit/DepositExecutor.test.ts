import { decodeFunctionData, erc20Abi } from "viem";
import { describe, expect, it, vi } from "vitest";

import { classifyWalletError } from "@sigla/account/server";
import { recordCriticalSpans } from "@sigla/observability/testing";
import type { Address } from "@sigla/shared-kernel";

import { InvalidDepositAmountError } from "../../domain/deposit/DepositError";
import { getDefaultFundingRoute, getFundingRoutes } from "../../domain/FundingRoute";
import { resolveUsdcRouting } from "../../domain/usdcRouting";
import { CCTP_EXTENSION_ABI, executeDeposit, type DepositWallet } from "./DepositExecutor";

const BRIDGE = "0x08cfc1B6b2dCF36A1480b99353A354AA8AC56f89";
const USDC = "0x1baAbB04529D43a73232B713C0FE471f7c7334d5";
const MASTER = "0x1111111111111111111111111111111111111111";
const CHAIN_ID = 421614;

function makeNetwork() {
  return {
    getCurrentNetwork: () => "mainnet" as const,
    getChainId: () => CHAIN_ID,
    getRpcUrl: () => "https://example.invalid",
    getLegacyBridgeAddress: () => BRIDGE as Address,
    getLegacyUsdcAddress: () => USDC as Address,
    getCircleUsdcAddress: () => USDC as Address,
    getCctpExtensionAddress: () => BRIDGE as Address,
    getCctpForwarderAddress: () => BRIDGE as Address,
    getCoreDepositWalletAddress: () => BRIDGE as Address,
    getHyperEvmRpcUrl: () => "https://hyperevm.invalid",
    getHyperEvmChainId: () => 999,
    getUsdcDecimals: () => 6,
    getMinDepositUsdc: () => "5",
    isCctpFundingEnabled: () => false,
  };
}

function makeRoute() {
  return getDefaultFundingRoute(
    getFundingRoutes(makeNetwork(), "deposit", resolveUsdcRouting(null, false)),
  );
}

function makeCctpRoute() {
  const network = {
    ...makeNetwork(),
    getCurrentNetwork: () => "testnet" as const,
    isCctpFundingEnabled: () => true,
  };
  return getDefaultFundingRoute(
    getFundingRoutes(
      network,
      "deposit",
      resolveUsdcRouting({ depositRoute: "cctp", withdrawalRoute: "cctp" }, true),
    ),
  );
}

function makeWallet(opts?: {
  custody?: "local" | "phone";
  sendError?: unknown;
  sendResult?: unknown;
  switchError?: unknown;
  latestBlock?: unknown;
  /** 钱包固定报这条链（模拟 switch resolve 却没真切 / 中途被用户切走）。 */
  stuckChain?: string;
}) {
  let currentChain = "0x1";
  const request = vi.fn(async (args: { method: string; params?: unknown }) => {
    if (args.method === "eth_chainId") return opts?.stuckChain ?? currentChain;
    if (args.method === "eth_getBlockByNumber") {
      if (opts && "latestBlock" in opts) return opts.latestBlock;
      return { baseFeePerGas: "0x1312d00" }; // 0.02 gwei
    }
    if (args.method === "eth_signTypedData_v4") return `0x${"11".repeat(64)}1b`;
    if (args.method === "wallet_switchEthereumChain" && opts?.switchError) {
      throw opts.switchError;
    }
    if (args.method === "wallet_switchEthereumChain") {
      currentChain = (args.params as [{ chainId: string }])[0].chainId;
      return undefined;
    }
    if (args.method === "eth_sendTransaction") {
      if (opts?.sendError) throw opts.sendError;
      return opts?.sendResult ?? "0xdeadbeef";
    }
    return undefined; // wallet_switchEthereumChain
  });
  const switchChain = vi.fn(() => Promise.resolve());
  const wallet: DepositWallet = {
    address: MASTER,
    custody: opts?.custody ?? "phone",
    label: "Test Wallet",
    getEthereumProvider: async () => ({ request }),
    switchChain,
  };
  return { wallet, request, switchChain };
}

describe("executeDeposit", () => {
  it("CCTP：签 EIP-3009 并把 forwarder/recipient/fee 绑定进 burn calldata", async () => {
    const { wallet, request } = makeWallet();
    const route = makeCctpRoute();
    if (route.deposit.kind !== "cctp") throw new Error("expected CCTP deposit route");
    const result = await executeDeposit({ wallet, route, amountUsdc: "10", cctpFeeUsdc: "0.2" });

    expect(result).toMatchObject({ routeId: "cctp", feeUsdc: "0.2", netUsdc: "9.8" });
    const signCall = request.mock.calls.find(([args]) => args.method === "eth_signTypedData_v4");
    expect(signCall).toBeDefined();
    const typedData = JSON.parse((signCall![0].params as [string, string])[1]) as {
      message: { to: string; value: string };
    };
    expect(typedData.message).toMatchObject({
      to: route.deposit.extensionAddress,
      value: "10000000",
    });

    const send = request.mock.calls.find(([args]) => args.method === "eth_sendTransaction")![0] as {
      params: [{ to: string; data: `0x${string}` }];
    };
    expect(send.params[0].to).toBe(route.deposit.extensionAddress);
    const decoded = decodeFunctionData({ abi: CCTP_EXTENSION_ABI, data: send.params[0].data });
    expect(decoded.functionName).toBe("batchDepositForBurnWithAuth");
    expect(decoded.args[1]).toMatchObject({
      amount: 10_000_000n,
      destinationDomain: 19,
      maxFee: 200_000n,
      minFinalityThreshold: 1000,
    });
    expect(decoded.args[1].mintRecipient).toBe(decoded.args[1].destinationCaller);
    expect(decoded.args[1].hookData.toLowerCase()).toContain(MASTER.slice(2).toLowerCase());
  });

  it("CCTP · 本地钱包 master（nativeConfirmation）：只交意图（金额 / 费上限 / 链），JS 不签 EIP-3009、不拼 calldata", async () => {
    const { wallet, request } = makeWallet({ custody: "local" });
    const sendCctpDeposit = vi.fn(() => Promise.resolve(`0x${"ab".repeat(32)}` as const));
    const local: DepositWallet = {
      ...wallet,
      custody: "local",
      nativeConfirmation: {
        signTypedDataBatch: vi.fn(),
        sendCctpDeposit,
        signBotAgentApproval: vi.fn(),
      },
    };

    const result = await executeDeposit({
      wallet: local,
      route: makeCctpRoute(),
      amountUsdc: "10",
      cctpFeeUsdc: "0.2",
    });

    expect(sendCctpDeposit).toHaveBeenCalledExactlyOnceWith({
      chainId: CHAIN_ID,
      amount: 10_000_000n,
      maxFee: 200_000n,
    });
    expect(result).toMatchObject({ txHash: `0x${"ab".repeat(32)}`, routeId: "cctp" });
    const signing = request.mock.calls.filter(([args]) =>
      ["eth_signTypedData_v4", "eth_sendTransaction"].includes(args.method),
    );
    expect(signing).toEqual([]);
  });

  it("Legacy · 本地钱包 master：仍走单笔 eth_sendTransaction（完整交易由金库单步批签）", async () => {
    const { wallet, request } = makeWallet({ custody: "local" });
    const sendCctpDeposit = vi.fn();
    const local: DepositWallet = {
      ...wallet,
      custody: "local",
      nativeConfirmation: {
        signTypedDataBatch: vi.fn(),
        sendCctpDeposit,
        signBotAgentApproval: vi.fn(),
      },
    };

    await executeDeposit({ wallet: local, route: makeRoute(), amountUsdc: "5", cctpFeeUsdc: null });

    expect(sendCctpDeposit).not.toHaveBeenCalled();
    expect(
      request.mock.calls.filter(([args]) => args.method === "eth_sendTransaction"),
    ).toHaveLength(1);
  });

  it("发交易带 fee cap 余量：maxFeePerGas = 最新 base fee × 2，tip = 0", async () => {
    // 钱包自估的 fee cap 贴着 base fee ⇒ 签名/确认期间 base fee 上涨即被节点拒
    // 「max fee per gas less than block base fee」。
    for (const [route, cctpFeeUsdc] of [
      [makeCctpRoute(), "0.2"],
      [makeRoute(), null],
    ] as const) {
      const { wallet, request } = makeWallet();
      await executeDeposit({ wallet, route, amountUsdc: "10", cctpFeeUsdc });
      const send = request.mock.calls.find(
        ([args]) => args.method === "eth_sendTransaction",
      )![0] as {
        params: [Record<string, unknown>];
      };
      expect(send.params[0]).toMatchObject({
        maxFeePerGas: "0x2625a00",
        maxPriorityFeePerGas: "0x0",
      });
    }
  });

  it("读不到 base fee 时不覆写 fee 字段，交回钱包自估", async () => {
    for (const latestBlock of [null, {}, { baseFeePerGas: "garbage" }]) {
      const { wallet, request } = makeWallet({ latestBlock });
      await executeDeposit({
        wallet,
        route: makeCctpRoute(),
        amountUsdc: "10",
        cctpFeeUsdc: "0.2",
      });
      const send = request.mock.calls.find(
        ([args]) => args.method === "eth_sendTransaction",
      )![0] as {
        params: [Record<string, unknown>];
      };
      expect(send.params[0]).not.toHaveProperty("maxFeePerGas");
      expect(send.params[0]).not.toHaveProperty("maxPriorityFeePerGas");
    }
  });

  it("CCTP：EIP-3009 typed data 显式声明 EIP712Domain（MetaMask 不会从 domain 推导）", async () => {
    // MetaMask 的 eth-sig-util 在 types 缺 EIP712Domain 时补空数组 ⇒ 域分隔符 = hash("EIP712Domain()")，
    // 与 USDC 合约不符 ⇒ receiveWithAuthorization 报 `FiatTokenV2: invalid signature`，
    // 钱包 gas 估算失败回退到区块上限（testnet 实测 MetaMask 显示 11200 ETH 网络费）。
    const { wallet, request } = makeWallet();
    const route = makeCctpRoute();
    await executeDeposit({ wallet, route, amountUsdc: "10", cctpFeeUsdc: "0.2" });

    const signCall = request.mock.calls.find(([args]) => args.method === "eth_signTypedData_v4");
    const typedData = JSON.parse((signCall![0].params as [string, string])[1]) as {
      types: Record<string, { name: string; type: string }[]>;
      domain: Record<string, unknown>;
    };
    expect(typedData.types["EIP712Domain"]).toEqual([
      { name: "name", type: "string" },
      { name: "version", type: "string" },
      { name: "chainId", type: "uint256" },
      { name: "verifyingContract", type: "address" },
    ]);
    expect(Object.keys(typedData.domain)).toEqual([
      "name",
      "version",
      "chainId",
      "verifyingContract",
    ]);
  });

  it("happy path：切链 + 发 transfer(bridge, units) 给 USDC 合约", async () => {
    const { wallet, request } = makeWallet();
    const res = await executeDeposit({
      wallet,
      route: makeRoute(),
      amountUsdc: "10.5",
      cctpFeeUsdc: null,
    });

    expect(res.txHash).toBe("0xdeadbeef");
    expect(res.amountUnits).toBe(10_500_000n);

    expect(request.mock.calls.some(([args]) => args.method === "wallet_switchEthereumChain")).toBe(
      true,
    );

    // 发的是 eth_sendTransaction，to = USDC 合约
    const send = request.mock.calls.find((c) => c[0].method === "eth_sendTransaction")![0] as {
      params: [{ from: string; to: string; data: `0x${string}` }];
    };
    expect(send.params[0].from).toBe(MASTER);
    expect(send.params[0].to).toBe(USDC);

    // calldata 解码回 transfer(bridge, 10_500_000)
    const decoded = decodeFunctionData({ abi: erc20Abi, data: send.params[0].data });
    expect(decoded.functionName).toBe("transfer");
    expect(decoded.args[0]).toBe(BRIDGE);
    expect(decoded.args[1]).toBe(10_500_000n);
  });

  it("低于最小额：抛 InvalidDepositAmountError，不发 tx", async () => {
    const { wallet, request } = makeWallet();
    await expect(
      executeDeposit({ wallet, route: makeRoute(), amountUsdc: "4.99", cctpFeeUsdc: null }),
    ).rejects.toBeInstanceOf(InvalidDepositAmountError);
    expect(request).not.toHaveBeenCalled();
  });

  it("非法金额（abc）：抛 InvalidDepositAmountError，不发 tx", async () => {
    const { wallet, request } = makeWallet();
    await expect(
      executeDeposit({ wallet, route: makeRoute(), amountUsdc: "abc", cctpFeeUsdc: null }),
    ).rejects.toBeInstanceOf(InvalidDepositAmountError);
    expect(request).not.toHaveBeenCalled();
  });

  it("phone 钱包通过 account 统一能力切链", async () => {
    const { wallet, request } = makeWallet();
    await executeDeposit({ wallet, route: makeRoute(), amountUsdc: "5", cctpFeeUsdc: null });

    const switchCall = request.mock.calls.find(
      (c) => c[0].method === "wallet_switchEthereumChain",
    )![0] as { params: [{ chainId: string }] };
    expect(switchCall.params[0].chainId).toBe(`0x${CHAIN_ID.toString(16)}`);
  });

  it("local 钱包与 phone 钱包一视同仁：对齐链、断言 eth_chainId、tx 带 chainId（SIGLA-1398 包 F）", async () => {
    const { wallet, request } = makeWallet({ custody: "local" });

    await executeDeposit({ wallet, route: makeRoute(), amountUsdc: "5", cctpFeeUsdc: null });

    const send = request.mock.calls.find(([args]) => args.method === "eth_sendTransaction")![0] as {
      params: [{ chainId: string }];
    };
    expect(send.params[0].chainId).toBe(`0x${CHAIN_ID.toString(16)}`);
  });

  it("🔴 钱包实际不在目标链 ⇒ preDispatch 类 ChainSwitchError，eth_sendTransaction 从不调用", async () => {
    for (const custody of ["phone", "local"] as const) {
      const { wallet, request } = makeWallet({ custody, stuckChain: "0x1" });

      await expect(
        executeDeposit({ wallet, route: makeRoute(), amountUsdc: "5", cctpFeeUsdc: null }),
      ).rejects.toMatchObject({ name: "ChainSwitchError" });
      expect(request.mock.calls.some(([args]) => args.method === "eth_sendTransaction")).toBe(
        false,
      );
    }
  });

  it("切链失败中止充值并保留统一错误分类", async () => {
    const { wallet, request } = makeWallet({ switchError: new Error("provider unavailable") });

    await expect(
      executeDeposit({ wallet, route: makeRoute(), amountUsdc: "5", cctpFeeUsdc: null }),
    ).rejects.toSatisfy((error: unknown) => classifyWalletError(error) === "chainSwitchFailed");
    expect(request.mock.calls.some(([args]) => args.method === "eth_sendTransaction")).toBe(false);
  });

  it("provider 拒绝发送时原样保留分类所需结构", async () => {
    const providerError = {
      code: 4001,
      message: "User rejected the request",
      data: { requestId: "sensitive-upstream-value" },
    };
    const { wallet } = makeWallet({ sendError: providerError });

    await expect(
      executeDeposit({ wallet, route: makeRoute(), amountUsdc: "5", cctpFeeUsdc: null }),
    ).rejects.toBe(providerError);
  });

  it("provider 返回非 hex hash：抛错", async () => {
    const { wallet } = makeWallet({ sendResult: 12345 });
    await expect(
      executeDeposit({ wallet, route: makeRoute(), amountUsdc: "5", cctpFeeUsdc: null }),
    ).rejects.toThrow(/non-hex/);
  });
});

// funding.deposit.submit（SIG-60）：成功 / 系统失败 / 用户侧失败三类，金额校验失败不进 span。
describe("executeDeposit · funding.deposit.submit span", () => {
  const legacy = { route: makeRoute(), amountUsdc: "5", cctpFeeUsdc: null };

  it("广播成功：status ok、无 tag", async () => {
    const recorder = recordCriticalSpans();
    try {
      await executeDeposit({ wallet: makeWallet().wallet, ...legacy });
      expect(recorder.spans).toEqual([
        { name: "funding.deposit.submit", op: "funding.deposit", status: 1, attributes: {} },
      ]);
    } finally {
      recorder.uninstall();
    }
  });

  it("钱包拒签（4001）/ 余额不够付 gas：用户侧，不算失败", async () => {
    const recorder = recordCriticalSpans();
    try {
      const rejected = Object.assign(new Error("User rejected the request."), { code: 4001 });
      const noGas = Object.assign(new Error("insufficient funds for gas * price + value"), {
        code: -32000,
      });
      await expect(
        executeDeposit({ wallet: makeWallet({ sendError: rejected }).wallet, ...legacy }),
      ).rejects.toBe(rejected);
      await expect(
        executeDeposit({ wallet: makeWallet({ sendError: noGas }).wallet, ...legacy }),
      ).rejects.toBe(noGas);
      expect(recorder.spans.map((span) => [span.status, span.attributes])).toEqual([
        [1, { outcome: "user_rejected" }],
        [1, { outcome: "insufficient_funds" }],
      ]);
    } finally {
      recorder.uninstall();
    }
  });

  it("RPC 拒收 / 非 hex 回执：系统失败，internal_error + failure_kind=broadcast", async () => {
    const recorder = recordCriticalSpans();
    try {
      const rpcDown = Object.assign(new Error("nonce too low"), { code: -32000 });
      await expect(
        executeDeposit({ wallet: makeWallet({ sendError: rpcDown }).wallet, ...legacy }),
      ).rejects.toBe(rpcDown);
      await expect(
        executeDeposit({ wallet: makeWallet({ sendResult: 42 }).wallet, ...legacy }),
      ).rejects.toThrow(/non-hex/);
      expect(recorder.spans.map((span) => [span.status, span.attributes])).toEqual([
        [2, { failure_kind: "broadcast" }],
        [2, { failure_kind: "broadcast" }],
      ]);
    } finally {
      recorder.uninstall();
    }
  });

  it("金额低于最小额：校验在 span 之外，不开 span", async () => {
    const recorder = recordCriticalSpans();
    try {
      await expect(
        executeDeposit({ wallet: makeWallet().wallet, ...legacy, amountUsdc: "4.99" }),
      ).rejects.toBeInstanceOf(InvalidDepositAmountError);
      expect(recorder.spans).toEqual([]);
    } finally {
      recorder.uninstall();
    }
  });
});
