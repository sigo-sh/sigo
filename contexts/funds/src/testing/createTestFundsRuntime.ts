/**
 * Funds runtime 测试摆设（对齐 `createTestSpotRuntime` / `createTestTradingSigner`）：真 hook 跑在注入的 I/O 上。
 *
 * - 读口未配 ⇒ 回空：钱包 / HyperEVM 余额 0、gas 价 0、提交前闸全开、ERC-20 到账模拟 clear、账本 / 到账检测空、
 *   来源 tx 回执永不回来（Flow 停在入账中）；
 * - HL info client 与 exchange 写口未配 ⇒ 方法一调即拒（点名漏摆的方法），不静默成功；
 * - 绕过 SDK 的 HTTP / 链上只读（usdcRouting、Circle / CoreDepositWallet 费率、HyperUnit 三个 endpoint、LI.FI 报价）
 *   未配 ⇒ 拒（点名漏摆的读口），等同收口前测试环境里的网络读失败：费率 / 报价走 fail closed 分支、usdcRouting 落 Legacy；
 * - USDT 兑换链端口未配 ⇒ 余额 0、allowance 0、回执 success，approve / swap 写一调即拒；
 * - 只给 `Partial`：要哪条摆哪条，其余走上面的缺省。
 */
import BigNumber from "bignumber.js";

import type { NetworkConfig } from "@sigla/shared-kernel";

import type { FundsInfoClient, FundsIo } from "../headless/providers/fundsIo";
import type {
  CoreEvmTransferArrivalSource,
  DepositSourceReceiptSource,
  FundsLedgerSource,
  FundsRuntime,
  WithdrawalArrivalSource,
} from "../headless/providers/fundsRuntime";
import type { FundsExchange } from "../infrastructure/FundsExchangeClient";
import type { HyperEvmReaderClient } from "../infrastructure/HyperEvmReader";
import type { UsdtSwapChain } from "../infrastructure/usdt-swap/UsdtSwapChain";

/** HyperEVM 只读 client 的可选替身：未摆的方法回空（余额 0、gas 0、回执 success）。 */
export type TestHyperEvmReader = Partial<HyperEvmReaderClient>;

/** USDT 兑换链端口的可选替身：未摆的读回空（余额 0、allowance 0、回执 success），approve / swap 写即拒。 */
export type TestUsdtSwapChain = Partial<UsdtSwapChain>;

export interface TestFundsIoOptions extends Partial<
  Omit<
    FundsIo,
    "createInfoClient" | "createExchange" | "createHyperEvmReader" | "createUsdtSwapChain"
  >
> {
  /** HL info client 方法替身（如 `preTransferCheck` / `userNonFundingLedgerUpdates`）；未摆的方法一调即拒。 */
  readonly info?: Partial<Record<keyof FundsInfoClient, unknown>>;
  /** HL exchange 写口方法替身（如 `sendAsset` / `usdClassTransfer`）；未摆的方法一调即拒。 */
  readonly exchange?: Partial<Record<keyof FundsExchange, unknown>>;
  /** HyperEVM 只读 client 替身。 */
  readonly hyperEvm?: TestHyperEvmReader;
  /** USDT 兑换链端口替身（不论入参，恒交出同一组方法）。 */
  readonly usdtSwapChain?: TestUsdtSwapChain;
}

export interface TestFundsRuntimeOptions {
  readonly io?: TestFundsIoOptions;
  readonly ledger?: Partial<FundsLedgerSource>;
  readonly withdrawalArrivals?: Partial<WithdrawalArrivalSource>;
  readonly coreEvmTransferArrivals?: Partial<CoreEvmTransferArrivalSource>;
  readonly depositSourceReceipts?: Partial<DepositSourceReceiptSource>;
}

/** 方法未摆即拒的替身对象（Proxy）：暴露漏摆，而不是让写路径静默成功。 */
function rejectingDouble<T extends object>(
  label: string,
  stubs: Partial<Record<string, unknown>> = {},
): T {
  return new Proxy(stubs, {
    get(target, property) {
      if (typeof property !== "string") return undefined;
      if (property in target) return target[property];
      // thenable 探测（`await client`）不能被当成方法调用
      if (property === "then") return undefined;
      return () =>
        Promise.reject(new Error(`TestFundsRuntime: ${label}.${property} has no double`));
    },
  }) as T;
}

/**
 * 写口每调一个方法先取一次 nonce：与真 `ExchangeClient` 签名时向 `nonceManager` 取 nonce 同口径——
 * 提现编排靠 nonce 源记下提现 action 的签名 nonce（`createWithdrawNonceTracker`），不取则成功也判结果未知。
 */
function drawingNonces<T extends object>(client: T, nonceManager?: () => number): T {
  if (nonceManager === undefined) return client;
  return new Proxy(client, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        nonceManager();
        return (value as (...params: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

function testHyperEvmReader(stubs: TestHyperEvmReader = {}): HyperEvmReaderClient {
  return {
    getBalance: () => Promise.resolve(0n),
    readContract: () => Promise.resolve(0n),
    multicall: ({ contracts }) =>
      Promise.resolve(contracts.map(() => ({ status: "success" as const, result: 0n }))),
    getGasPrice: () => Promise.resolve(0n),
    estimateGas: () => Promise.resolve(0n),
    waitForTransactionReceipt: () => Promise.resolve({ status: "success" as const }),
    ...stubs,
  };
}

function testUsdtSwapChain(stubs: TestUsdtSwapChain = {}): UsdtSwapChain {
  const write = (method: string) => () =>
    Promise.reject(new Error(`TestFundsRuntime: usdtSwapChain.${method} has no double`));
  return {
    readUsdtBalance: () => Promise.resolve(new BigNumber(0)),
    readUsdcBalance: () => Promise.resolve(new BigNumber(0)),
    readAllowance: () => Promise.resolve(0n),
    sendApprove: write("sendApprove"),
    sendSwap: write("sendSwap"),
    waitForReceipt: () => Promise.resolve("success"),
    ...stubs,
  };
}

/** 未摆的 HTTP / 链上只读：一调即拒，点名读口。 */
function missingRead(name: string) {
  return () => Promise.reject(new Error(`TestFundsRuntime: io.${name} has no double`));
}

/** 测试用 I/O：缺省见文件头。 */
export function createTestFundsIo(options: TestFundsIoOptions = {}): FundsIo {
  const { info, exchange, hyperEvm, usdtSwapChain, ...reads } = options;
  return {
    createInfoClient: (_network: NetworkConfig) => rejectingDouble<FundsInfoClient>("info", info),
    createExchange: (_network, _wallet, nonceManager) =>
      drawingNonces(rejectingDouble<FundsExchange>("exchange", exchange), nonceManager),
    createHyperEvmReader: () => testHyperEvmReader(hyperEvm),
    readHyperEvmWithdrawalGate: () =>
      Promise.resolve({
        coreDepositWalletPaused: false,
        usdcPaused: false,
        recipientBlacklisted: false,
      }),
    simulateLinkedTransfer: () => Promise.resolve("clear"),
    readWalletUsdcBalance: () => Promise.resolve(new BigNumber(0)),
    readWalletNativeBalance: () => Promise.resolve(new BigNumber(0)),
    readUsdcRouting: missingRead("readUsdcRouting"),
    readCctpDepositFee: missingRead("readCctpDepositFee"),
    readCctpWithdrawFee: missingRead("readCctpWithdrawFee"),
    readUnitVendorQuotes: missingRead("readUnitVendorQuotes"),
    readUnitGeneratedAddress: missingRead("readUnitGeneratedAddress"),
    readUnitOperations: missingRead("readUnitOperations"),
    readHyperUnitProtocolReferences: missingRead("readHyperUnitProtocolReferences"),
    readUsdtSwapQuote: missingRead("readUsdtSwapQuote"),
    createUsdtSwapChain: () => testUsdtSwapChain(usdtSwapChain),
    ...reads,
  };
}

export function createTestFundsRuntime(options: TestFundsRuntimeOptions = {}): FundsRuntime {
  return {
    io: createTestFundsIo(options.io),
    ledger: {
      subscribe: () => () => undefined,
      read: () => Promise.resolve([]),
      ...options.ledger,
    },
    withdrawalArrivals: { read: () => Promise.resolve([]), ...options.withdrawalArrivals },
    coreEvmTransferArrivals: {
      read: () => Promise.resolve([]),
      ...options.coreEvmTransferArrivals,
    },
    depositSourceReceipts: {
      wait: () => new Promise(() => undefined),
      ...options.depositSourceReceipts,
    },
  };
}
