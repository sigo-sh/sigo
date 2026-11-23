import { decodeFunctionData, encodeFunctionData, parseAbi } from "viem";
import { describe, expect, it, vi } from "vitest";

import golden from "./lifiQuote.mainnet.golden.json";
import {
  decodeUsdtSwapQuote,
  readUsdtSwapQuote,
  UsdtSwapQuoteError,
  type ReadUsdtSwapQuoteParams,
} from "./LifiQuoteReader";
import { getUsdtSwapConfig } from "./usdtSwapConfig";

// 金样本：2026-09-27 mainnet 真实 `/v1/quote` 响应（5 USDT），见 FINDINGS「SIGLA-879 spike」。录制时的 integrator 是改名前的旧名，
// 品牌改名（ADR-0304）时 JSON 字段与 calldata 里的 integrator 字符串按同长度改写成 `sigla`，其余字节未动。
const WALLET = "0x1924b8561eef20e70ede628a296175d358be80e5";
const NATIVE_USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";

const params: ReadUsdtSwapQuoteParams = {
  config: getUsdtSwapConfig("mainnet")!,
  fromAddress: WALLET,
  fromAmountUnits: 5_000_000n,
  usdc: { address: NATIVE_USDC, decimals: 6 },
};

type Wire = typeof golden;

function tamper(mutate: (wire: Wire) => void): Wire {
  const wire = structuredClone(golden);
  mutate(wire);
  return wire;
}

describe("decodeUsdtSwapQuote — 金样本", () => {
  it("解出到手额 / 最坏到手额 / approvalAddress / 待签交易", () => {
    const quote = decodeUsdtSwapQuote(golden, params);

    expect(quote).toEqual({
      fromAmountUnits: 5_000_000n,
      toAmountUsdc: "4.986748",
      toAmountMinUsdc: "4.961814",
      slippage: "0.005",
      approvalAddress: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE",
      transaction: {
        to: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE",
        data: golden.transactionRequest.data,
        chainId: 42161,
        gas: golden.transactionRequest.gasLimit,
      },
    });
  });
});

describe("decodeUsdtSwapQuote — 防篡改：任一不符整条拒收", () => {
  it.each<[string, (wire: Wire) => void]>([
    [
      "收款方不是用户钱包（如 bridge2）",
      (w) => {
        w.action.toAddress = "0x2df1c51e09aecf9cacb7bc98cb1742757f163df7";
      },
    ],
    [
      "toToken 不是 deposit route 的 USDC",
      (w) => {
        w.action.toToken.address = "0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8";
      },
    ],
    [
      "fromToken 不是 USDT",
      (w) => {
        w.action.fromToken.address = "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1";
      },
    ],
    [
      "输入额与请求不符（approve 额度会对不上）",
      (w) => {
        w.action.fromAmount = "5000001";
      },
    ],
    [
      "交易带原生 value",
      (w) => {
        w.transactionRequest.value = "0x1";
      },
    ],
    [
      "交易链不是 Arbitrum One",
      (w) => {
        w.transactionRequest.chainId = 1;
      },
    ],
    [
      "toAmountMin > toAmount",
      (w) => {
        w.estimate.toAmountMin = "9999999999";
      },
    ],
    [
      "approve spender 不是 LI.FI Diamond",
      (w) => {
        w.estimate.approvalAddress = "0x000000000000000000000000000000000000dEaD";
      },
    ],
    [
      "待签交易目标不是 LI.FI Diamond",
      (w) => {
        w.transactionRequest.to = "0x000000000000000000000000000000000000dEaD";
      },
    ],
    [
      "approvalAddress 非地址",
      (w) => {
        w.estimate.approvalAddress = "lifi";
      },
    ],
  ])("%s", (_label, mutate) => {
    expect(() => decodeUsdtSwapQuote(tamper(mutate), params)).toThrow(
      expect.objectContaining({ kind: "invalid" }),
    );
  });
});

describe("readUsdtSwapQuote", () => {
  it("请求参数对齐官方：同链 42161、slippage 0.005、integrator 用 Sigla 自有 id、收款方钉死钱包", async () => {
    const get = vi.fn().mockResolvedValue(golden);

    await readUsdtSwapQuote({ ...params, get });

    const url = new URL(get.mock.calls[0]![0] as string);
    expect(`${url.origin}${url.pathname}`).toBe("https://li.quest/v1/quote");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      fromChain: "42161",
      toChain: "42161",
      fromToken: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9",
      toToken: NATIVE_USDC,
      fromAddress: WALLET,
      toAddress: WALLET,
      fromAmount: "5000000",
      slippage: "0.005",
      integrator: "sigla",
    });
  });

  it("网络 / 429 失败 ⇒ unavailable（不是 invalid）", async () => {
    const error = await readUsdtSwapQuote({
      ...params,
      get: () => Promise.reject(new Error("429")),
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UsdtSwapQuoteError);
    expect(error).toMatchObject({ kind: "unavailable" });
  });

  it("testnet 无配置（LI.FI 不支持 Arbitrum Sepolia）", () => {
    expect(getUsdtSwapConfig("testnet")).toBeNull();
  });
});

// ── calldata ABI 解码断言（SIGLA-1398 包 H，SIGLA-881 前置）──
// 金样本 calldata = swapTokensMultipleV3ERC20ToERC20（selector 0x5fd9ae2e，mainnet 只读 quote 实录）。
// 篡改走「解码 → 改一个参数 → 重新编码」，让 JSON 元数据原封不动、只有 calldata 与它不一致。
const SWAP_ABI = parseAbi([
  "struct SwapData { address callTo; address approveTo; address sendingAssetId; address receivingAssetId; uint256 fromAmount; bytes callData; bool requiresDeposit; }",
  "function swapTokensMultipleV3ERC20ToERC20(bytes32 _transactionId, string _integrator, string _referrer, address _receiver, uint256 _minAmountOut, SwapData[] _swapData)",
  "function swapTokensSingleV3ERC20ToERC20(bytes32 _transactionId, string _integrator, string _referrer, address _receiver, uint256 _minAmountOut, SwapData _swapData)",
]);

interface SwapStep {
  callTo: string;
  approveTo: string;
  sendingAssetId: string;
  receivingAssetId: string;
  fromAmount: bigint;
  callData: string;
  requiresDeposit: boolean;
}
type SwapArgs = [string, string, string, string, bigint, SwapStep[]];

function reencode(mutate: (args: SwapArgs) => void): Wire {
  const wire = structuredClone(golden);
  const decoded = decodeFunctionData({
    abi: SWAP_ABI,
    data: golden.transactionRequest.data as `0x${string}`,
  });
  const args = structuredClone(decoded.args) as unknown as SwapArgs;
  mutate(args);
  wire.transactionRequest.data = encodeFunctionData({
    abi: SWAP_ABI,
    functionName: "swapTokensMultipleV3ERC20ToERC20",
    args: args as never,
  });
  return wire;
}

describe("decodeUsdtSwapQuote — calldata 解码断言", () => {
  it("金样本 calldata 与 JSON 元数据一致 ⇒ 通过", () => {
    expect(() =>
      decodeUsdtSwapQuote(
        reencode(() => undefined),
        params,
      ),
    ).not.toThrow();
  });

  it("🔴 calldata 的 _receiver 被改成别人，JSON 仍写用户钱包 ⇒ 拒收", () => {
    const wire = reencode((args) => {
      args[3] = "0x2df1c51e09aecf9cacb7bc98cb1742757f163df7";
    });
    expect(() => decodeUsdtSwapQuote(wire, params)).toThrow(/calldata receiver/);
  });

  it("🔴 calldata 的 _minAmountOut 被调低（JSON toAmountMin 不变）⇒ 拒收", () => {
    const wire = reencode((args) => {
      args[4] = 1n;
    });
    expect(() => decodeUsdtSwapQuote(wire, params)).toThrow(/minAmountOut/);
  });

  it("calldata 的 _minAmountOut 高于 JSON toAmountMin ⇒ 放行（更严格不算篡改）", () => {
    const wire = reencode((args) => {
      args[4] = args[4] + 1n;
    });
    expect(() => decodeUsdtSwapQuote(wire, params)).not.toThrow();
  });

  it("🔴 未知 selector ⇒ fail closed 拒收", () => {
    const wire = structuredClone(golden);
    wire.transactionRequest.data = `0xdeadbeef${golden.transactionRequest.data.slice(10)}`;
    expect(() => decodeUsdtSwapQuote(wire, params)).toThrow(
      /unsupported or malformed swap calldata/,
    );
  });

  it("selector 对但参数被截断 ⇒ 拒收", () => {
    const wire = structuredClone(golden);
    wire.transactionRequest.data = golden.transactionRequest.data.slice(
      0,
      200,
    ) as typeof wire.transactionRequest.data;
    expect(() => decodeUsdtSwapQuote(wire, params)).toThrow(
      /unsupported or malformed swap calldata/,
    );
  });

  it("calldata 输入额 / 输入 token / 输出 token 与请求不符 ⇒ 拒收", () => {
    expect(() =>
      decodeUsdtSwapQuote(
        reencode((args) => {
          args[5][0]!.fromAmount = 6_000_000n;
        }),
        params,
      ),
    ).toThrow(/calldata input amount/);
    expect(() =>
      decodeUsdtSwapQuote(
        reencode((args) => {
          args[5][0]!.sendingAssetId = NATIVE_USDC;
        }),
        params,
      ),
    ).toThrow(/calldata input token/);
    expect(() =>
      decodeUsdtSwapQuote(
        reencode((args) => {
          args[5][1]!.receivingAssetId = "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9";
        }),
        params,
      ),
    ).toThrow(/calldata output token/);
  });

  it("SingleV3 入口同样断言 receiver / minAmountOut", () => {
    const decoded = decodeFunctionData({
      abi: SWAP_ABI,
      data: golden.transactionRequest.data as `0x${string}`,
    });
    const [id, integrator, referrer, receiver, minOut, steps] = decoded.args as unknown as SwapArgs;
    const single = (receiverArg: string, minArg: bigint) => {
      const wire = structuredClone(golden);
      wire.transactionRequest.data = encodeFunctionData({
        abi: SWAP_ABI,
        functionName: "swapTokensSingleV3ERC20ToERC20",
        args: [
          id,
          integrator,
          referrer,
          receiverArg,
          minArg,
          { ...steps[0], receivingAssetId: NATIVE_USDC },
        ] as never,
      });
      return wire;
    };
    expect(() => decodeUsdtSwapQuote(single(receiver, minOut), params)).not.toThrow();
    expect(() =>
      decodeUsdtSwapQuote(single("0x2df1c51e09aecf9cacb7bc98cb1742757f163df7", minOut), params),
    ).toThrow(/calldata receiver/);
    expect(() => decodeUsdtSwapQuote(single(receiver, 1n), params)).toThrow(/minAmountOut/);
  });
});
