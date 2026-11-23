/**
 * WithdrawExecutor — USDC 提现的 headless 执行器（纯函数核心，可脱 React 单测）。
 *
 * 提现 = master 钱包签 HL `withdraw3` user-signed action（EIP-712），HL 即时扣账、
 * ~5 分钟后 USDC 到 Arbitrum destination。固定 1 USDC gas 费从提现金额中扣。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#initiate-a-withdrawal-request
 *
 * ⚠️ 账户模式两条路（`isUnified` 入参决定，源自 HL `userAbstraction` 端点）：
 * - **统一账户（unified / portfolioMargin）**：余额统一在 spot、`usdClassTransfer` 被 HL
 *   **禁用**（"Action disabled when unified account is active"）→ 跳过划转，**直接 `withdraw3`**
 *   （HL 从 unified 余额扣）。上限按 spot 口径。
 * - **分离账户**：withdraw3 从 perp USDC 扣，而 bridge 充值的 USDC 落在 spot；金额超出 perp
 *   withdrawable 时先 `usdClassTransfer`（spot→perp）补足缺口再提。
 * 文档：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes
 *
 * 本地钱包原子批签（ADR-0178 / SIGLA-1508）：有 `nativeBatch` 且需补足时，确认前一次构建
 * `[UsdClassTransfer(toPerp), Withdraw|SendToEvmWithData]`，一面 `signTypedDataBatch`、一次 user
 * presence；按序广播，第一步失败即停、余下签名丢弃。补足金额在确认前按 clearinghouse 快照定死
 * （BigNumber），确认后不在批内改金额——第二步因余额变化失败 ⇒ 整批作废、重新确认。
 * 无原生批签面（Privy / 外部钱包）仍逐签。`onProgress` 发布实际执行计划进度。
 */
import type { NativeConfirmation } from "@sigla/account";
import { captureUserSignedAction, presignedSigningWallet } from "@sigla/account/server";
import {
  safeBN,
  type Address,
  type NetworkConfig,
  type NumericInput,
  type SigningWallet,
} from "@sigla/shared-kernel";

import type { FundingRoute } from "../../domain/FundingRoute";
import { minimumWithdrawForRoute } from "../../domain/fundingRouteAmount";
import {
  assertWithdrawAmount,
  quantizeWithdrawMaximum,
} from "../../domain/withdraw/withdrawAmount";
import { WithdrawWriteError } from "../../domain/withdraw/WithdrawError";
import type { WithdrawalSigningStep } from "../../domain/withdrawal-flow/WithdrawalFlow";
import { dispatchWithdrawWrite } from "./withdrawDispatch";

/** 执行器对 SDK ExchangeClient 的最小依赖（结构性，便于单测 mock）。 */
export interface WithdrawExchange {
  withdraw3(params: { destination: Address; amount: string }): Promise<unknown>;
  sendToEvmWithData(params: {
    token: "USDC";
    amount: string;
    sourceDex: "spot" | "";
    destinationRecipient: Address;
    addressEncoding: "hex";
    destinationChainId: number;
    gasLimit: number;
    data: "0x";
  }): Promise<unknown>;
  usdClassTransfer(params: { amount: string; toPerp: boolean }): Promise<unknown>;
}

/**
 * 本地钱包原子批签端口（SIGLA-1508）：确认前干跑截取 typed data → 一面签完 → 同参同 nonce 回放广播。
 * 由 `useWithdraw` 在 master 带 `nativeConfirmation` 时注入。
 */
export interface WithdrawNativeBatch {
  readonly address: Address;
  readonly network: NetworkConfig;
  readonly signTypedDataBatch: NativeConfirmation["signTypedDataBatch"];
  /** 与逐签路径共用的 nonce 源；批路径在确认前一次取两个递增 nonce。 */
  readonly nextNonce: () => number;
  readonly exchangeFactory: (deps: {
    wallet: SigningWallet;
    nonceManager: () => number;
  }) => WithdrawExchange;
}

/** 提现资金口径输入（调用方从 AccountSummary 读模型取）。 */
export interface WithdrawBalances {
  /** perp 口径可提（clearinghouseState.withdrawable）。 */
  readonly perpWithdrawable: NumericInput;
  /** AccountSummary mode-aware 可提额；点击 MAX、手输校验与 executor 共用。 */
  readonly maxWithdrawableUsdc: NumericInput;
}

/** 执行计划进度 = Withdrawal Flow 签名阶段的步骤（同一形态，执行器只负责发布）。 */
export type WithdrawProgress = WithdrawalSigningStep;

export interface ExecuteWithdrawParams {
  readonly exchange: WithdrawExchange;
  readonly route: FundingRoute;
  /** 提现目标地址（= master 地址，v1 不支持自定义 destination）。 */
  readonly destination: Address;
  /** 用户输入的 human USDC 金额（固定费从中扣除）。 */
  readonly amountUsdc: string;
  /** CCTP route 必填，由 CoreDepositWallet 查询；legacy 必须为 null。 */
  readonly cctpFeeUsdc: string | null;
  readonly balances: WithdrawBalances;
  /**
   * 统一余额账户（unified / portfolio margin）。HL 在此模式下**禁用 `usdClassTransfer`**
   * （"Action disabled when unified account is active"）、余额统一在 spot——故**跳过 spot→perp
   * 划转，直接 withdraw3**（HL 从 unified 余额扣）。false = 分离账户，走划转编排。
   */
  readonly isUnified: boolean;
  /**
   * 本地钱包原子批签（ADR-0178）：分离账户需 spot→perp 补足时走两步一批；缺省逐签。
   */
  readonly nativeBatch?: WithdrawNativeBatch | undefined;
  /** 进入各 user-signed action 时发布其在本次实际执行计划中的位置。 */
  readonly onProgress?: ((progress: WithdrawProgress) => void) | undefined;
}

export interface WithdrawResult {
  /** 实际提交 withdraw3 的金额（已截断到 6 位小数）。 */
  readonly amountUsdc: string;
  /** 编排时从 spot 划到 perp 的金额；无需编排为 null。 */
  readonly spotToPerpUsdc: string | null;
}

function cctpWithdrawParams(
  route: Extract<FundingRoute, { id: "cctp" }>,
  destination: Address,
  amount: string,
  sourceDex: "spot" | "",
) {
  return {
    token: "USDC" as const,
    amount,
    sourceDex,
    destinationRecipient: destination,
    addressEncoding: "hex" as const,
    destinationChainId: route.withdraw.destinationDomain,
    gasLimit: route.withdraw.gasLimit,
    data: route.withdraw.data,
  };
}

/** 单步提现腿（无补足，或统一账户）。 */
async function submitWithdrawLeg(
  exchange: WithdrawExchange,
  route: FundingRoute,
  destination: Address,
  amountUsdc: string,
  sourceDex: "spot" | "",
): Promise<void> {
  if (route.id === "cctp") {
    await dispatchWithdrawWrite(() =>
      exchange.sendToEvmWithData(cctpWithdrawParams(route, destination, amountUsdc, sourceDex)),
    );
    return;
  }
  await dispatchWithdrawWrite(() => exchange.withdraw3({ destination, amount: amountUsdc }));
}

/**
 * 分离账户补足 + 提现：确认前定死两步 typed data 与 nonce，一面批签，按序广播。
 * 金额在进入本函数前已按 balances 快照算死，批内不再重读 / 改金额。
 */
async function executeNativeTopUpBatch(params: {
  readonly nativeBatch: WithdrawNativeBatch;
  readonly route: FundingRoute;
  readonly destination: Address;
  readonly amountUsdc: string;
  readonly transferAmount: string;
  readonly onProgress?: ((progress: WithdrawProgress) => void) | undefined;
}): Promise<void> {
  const { nativeBatch, route, destination, amountUsdc, transferAmount, onProgress } = params;
  const { address, network, signTypedDataBatch, nextNonce, exchangeFactory } = nativeBatch;

  // 进度先推进到各步，再取 nonce——withdrawNonceTracker 靠 phase===withdraw 记提现 nonce。
  onProgress?.({ phase: "transfer", step: 1, total: 2 });
  const transferNonce = nextNonce();
  onProgress?.({ phase: "withdraw", step: 2, total: 2 });
  const withdrawNonce = nextNonce();

  // 第一次广播之前没有任何 wire 调用：这段里的一切失败（捕获 typed data、用户在原生签名窗取消、
  // 设备安全门失败、签名数不符）都确定没提交，标 `preDispatch`。不标就会被 `withdrawSubmissionDisposition`
  // fail closed 成 `unknown`，叠加上面已记下的提现 nonce，Flow 误进 `confirming`（SIGLA-2100）。
  // 用户取消的 4001 留在 cause 链上，壳按 `userRejected` 走「已取消」文案。
  const signBeforeBroadcast = async () => {
    const transferTypedData = await captureUserSignedAction(address, network, (wallet) =>
      exchangeFactory({ wallet, nonceManager: () => transferNonce }).usdClassTransfer({
        amount: transferAmount,
        toPerp: true,
      }),
    );
    const withdrawTypedData = await captureUserSignedAction(address, network, (wallet) => {
      const exchange = exchangeFactory({ wallet, nonceManager: () => withdrawNonce });
      return route.id === "cctp"
        ? exchange.sendToEvmWithData(cctpWithdrawParams(route, destination, amountUsdc, ""))
        : exchange.withdraw3({ destination, amount: amountUsdc });
    });

    const signatures = await signTypedDataBatch([transferTypedData, withdrawTypedData]);
    if (signatures.length !== 2 || signatures[0] === undefined || signatures[1] === undefined) {
      throw new WithdrawWriteError(
        "preDispatch",
        "executeWithdraw: native batch returned a mismatched signature count",
      );
    }
    return {
      transferTypedData,
      withdrawTypedData,
      transferSignature: signatures[0],
      withdrawSignature: signatures[1],
    };
  };
  const { transferTypedData, withdrawTypedData, transferSignature, withdrawSignature } =
    await signBeforeBroadcast().catch((error: unknown) => {
      if (error instanceof WithdrawWriteError) throw error;
      throw new WithdrawWriteError(
        "preDispatch",
        "executeWithdraw: native batch failed before broadcast",
        { cause: error },
      );
    });

  // 按序广播：第一腿失败即停，第二腿签名丢弃（ADR-0178 决策 4）。
  await dispatchWithdrawWrite(() =>
    exchangeFactory({
      wallet: presignedSigningWallet(address, network, transferTypedData, transferSignature),
      nonceManager: () => transferNonce,
    }).usdClassTransfer({ amount: transferAmount, toPerp: true }),
  );
  await dispatchWithdrawWrite(() => {
    const exchange = exchangeFactory({
      wallet: presignedSigningWallet(address, network, withdrawTypedData, withdrawSignature),
      nonceManager: () => withdrawNonce,
    });
    return route.id === "cctp"
      ? exchange.sendToEvmWithData(cctpWithdrawParams(route, destination, amountUsdc, ""))
      : exchange.withdraw3({ destination, amount: amountUsdc });
  }, transferAmount);
}

export async function executeWithdraw({
  exchange,
  route,
  destination,
  amountUsdc,
  cctpFeeUsdc,
  balances,
  isUnified,
  nativeBatch,
  onProgress,
}: ExecuteWithdrawParams): Promise<WithdrawResult> {
  if (route.id === "hyperevm") {
    // HyperEVM route 执行走 CoreEvmTransferExecutor（`executeCoreToEvm`），不进本执行器。
    throw new WithdrawWriteError(
      "preDispatch",
      "executeWithdraw: HyperEVM route must use executeCoreToEvm instead",
    );
  }
  if (route.id === "legacy-bridge" && cctpFeeUsdc !== null) {
    // 任何 wire 调用之前的本地不变量违规——确定没发出去，别让它 fail closed 成「结果未知」。
    throw new WithdrawWriteError("preDispatch", "Legacy withdrawal cannot use a CCTP fee");
  }
  const perp = safeBN(balances.perpWithdrawable);
  const maxWithdrawable = quantizeWithdrawMaximum(balances.maxWithdrawableUsdc);

  // 统一账户：余额统一在 spot，usdClassTransfer 被 HL 禁用 → 跳过划转，直接 withdraw3。
  // 上限采信 AccountSummary 的 spot total-hold mode-aware 口径。
  if (isUnified) {
    const amount = assertWithdrawAmount(
      amountUsdc,
      maxWithdrawable,
      minimumWithdrawForRoute(route, cctpFeeUsdc),
    );
    onProgress?.({ phase: "withdraw", step: 1, total: 1 });
    await submitWithdrawLeg(exchange, route, destination, amount.toFixed(), "spot");
    return { amountUsdc: amount.toFixed(), spotToPerpUsdc: null };
  }

  // 分离账户：
  // 1. 金额校验（domain）：信任调用方传入的 mode-aware 安全上限。
  const amount = assertWithdrawAmount(
    amountUsdc,
    maxWithdrawable,
    minimumWithdrawForRoute(route, cctpFeeUsdc),
  );

  // 2. 缺口编排：金额超出 perp withdrawable 的部分先从 spot 划到 perp（确认前定死，批内不改）。
  const shortfall = amount.minus(perp);
  const requiresTransfer = shortfall.isGreaterThan(0);
  if (!requiresTransfer) {
    onProgress?.({ phase: "withdraw", step: 1, total: 1 });
    await submitWithdrawLeg(exchange, route, destination, amount.toFixed(), "");
    return { amountUsdc: amount.toFixed(), spotToPerpUsdc: null };
  }

  const transferAmount = shortfall.toFixed();

  // 本地钱包：两步一批签（SIGLA-1508）。Privy / 外部钱包没有 nativeBatch ⇒ 仍逐签。
  if (nativeBatch !== undefined) {
    await executeNativeTopUpBatch({
      nativeBatch,
      route,
      destination,
      amountUsdc: amount.toFixed(),
      transferAmount,
      onProgress,
    });
    return { amountUsdc: amount.toFixed(), spotToPerpUsdc: transferAmount };
  }

  onProgress?.({ phase: "transfer", step: 1, total: 2 });
  await dispatchWithdrawWrite(() =>
    exchange.usdClassTransfer({ amount: transferAmount, toPerp: true }),
  );

  // 3. 发起提现（HL 即时扣账，~5min 到 Arbitrum）
  onProgress?.({ phase: "withdraw", step: 2, total: 2 });
  if (route.id === "cctp") {
    await dispatchWithdrawWrite(
      () =>
        exchange.sendToEvmWithData(cctpWithdrawParams(route, destination, amount.toFixed(), "")),
      transferAmount,
    );
  } else {
    await dispatchWithdrawWrite(
      () => exchange.withdraw3({ destination, amount: amount.toFixed() }),
      transferAmount,
    );
  }

  return { amountUsdc: amount.toFixed(), spotToPerpUsdc: transferAmount };
}
